import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { processAndSaveEvidence } from "@/lib/evidence";
import { deleteTenantFile } from "@/lib/storage";
import path from "path";

const uploadEvidenceSchema = z.object({
  inspectionId: z.string().uuid(),
  pieceNumber: z.number().int().min(1).max(5).nullable().optional(),
  defectId: z.string().uuid().nullable().optional(),
  inspectionItemId: z.string().uuid().nullable().optional(),
  reworkOrderId: z.string().uuid().nullable().optional(),
  evidenceType: z
    .enum(["inspection_photo", "defect_photo", "rework_before", "rework_after"])
    .default("inspection_photo"),
  originalImageBase64: z.string().min(10),
  watermarkedImageBase64: z.string().nullable().optional(),
  fileName: z.string().optional(),
  deviceCapturedAt: z.string().datetime().optional(),
  cameraMetadata: z.record(z.unknown()).optional(),
});

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const tenantId = session.user.tenantId;

  // RBAC: Requires evidence:capture
  if (!hasPermission(session.user.roleId, "evidence:capture") && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: You lack permission to capture or upload QC evidence." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
  }

  const parsed = uploadEvidenceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const {
    inspectionId,
    pieceNumber,
    defectId,
    inspectionItemId,
    evidenceType,
    originalImageBase64,
    watermarkedImageBase64,
    fileName,
    deviceCapturedAt: clientDeviceTime,
    cameraMetadata,
  } = parsed.data;

  const deviceCapturedAt = clientDeviceTime || new Date().toISOString();

  const uploadResult = await withTenantContext(
    {
      tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify inspection belongs to current tenant and load metadata for watermark
      const inspRes = await client.query(
        `SELECT qi.id, qi.inspection_number, qi.stage, qi.order_id, qi.order_item_id,
                qi.product_id, po.order_number, p.sku, p.name AS product_name,
                c.name AS company_name, c.watermark_text,
                u.full_name AS inspector_name
         FROM qc_inspections qi
         JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
         JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
         JOIN companies c ON c.id = qi.tenant_id
         LEFT JOIN users u ON u.id = qi.inspector_id
         WHERE qi.tenant_id = $1 AND qi.id = $2`,
        [tenantId, inspectionId]
      );

      if (inspRes.rows.length === 0) {
        return { error: "Inspection not found or access denied.", status: 404 };
      }
      const insp = inspRes.rows[0];

      // 2. If defectId specified, verify defect belongs to this inspection & tenant
      let defectCode: string | null = null;
      if (defectId) {
        const defectRes = await client.query(
          `SELECT defect_code FROM qc_defects WHERE tenant_id = $1 AND id = $2 AND inspection_id = $3`,
          [tenantId, defectId, inspectionId]
        );
        if (defectRes.rows.length > 0) {
          defectCode = defectRes.rows[0].defect_code;
        }
      }

      // 3. Process, hash, and persist dual-copy evidence to private storage
      const stored = await processAndSaveEvidence({
        tenantId,
        inspectionId,
        orderId: insp.order_id,
        orderItemId: insp.order_item_id,
        pieceNumber,
        defectId,
        inspectionItemId,
        evidenceType,
        originalImageBase64,
        watermarkedImageBase64,
        fileName,
        deviceCapturedAt,
        createdBy: session.user.userId,
        companyName: insp.company_name,
        companyWatermark: insp.watermark_text || "CONFIDENTIAL QA",
        orderNumber: insp.order_number,
        sku: insp.sku,
        inspectionNumber: insp.inspection_number,
        inspectorName: session.user.fullName,
        defectCode,
        cameraMetadata,
      });

      // 4. Insert into qc_evidence under RLS & record audit log (with rollback protection)
      let evidence;
      try {
        const insertRes = await client.query(
          `INSERT INTO qc_evidence (
            id, tenant_id, inspection_id, order_id, order_item_id, piece_number,
            defect_id, inspection_item_id, evidence_type, original_file_path,
            watermarked_file_path, file_name, file_size_bytes, mime_type,
            sha256_original, sha256_watermarked, device_captured_at, server_received_at,
            created_by, watermark_text_burned, metadata
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10,
            $11, $12, $13, $14,
            $15, $16, $17, $18,
            $19, $20, $21
          ) RETURNING *`,
          [
            stored.id,
            tenantId,
            inspectionId,
            insp.order_id,
            insp.order_item_id,
            pieceNumber || null,
            defectId || null,
            inspectionItemId || null,
            evidenceType,
            stored.originalFilePath,
            stored.watermarkedFilePath,
            stored.fileName,
            stored.fileSizeBytes,
            stored.mimeType,
            stored.sha256Original,
            stored.sha256Watermarked,
            stored.deviceCapturedAt,
            stored.serverReceivedAt,
            session.user.userId,
            stored.watermarkTextBurned,
            JSON.stringify(cameraMetadata || {}),
          ]
        );

        evidence = insertRes.rows[0];

        // 5. Append-only Audit Log
        await recordAuditEvent({
          tenantId,
          userId: session.user.userId,
          actorRole: session.user.roleId,
          action: "EVIDENCE_CAPTURED",
          entityType: "qc_evidence",
          entityId: evidence.id,
          changes: {
            inspectionId,
            pieceNumber,
            defectId,
            evidenceType,
            sha256Original: stored.sha256Original,
            serverReceivedAt: stored.serverReceivedAt.toISOString(),
          },
          ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
        });
      } catch (dbErr) {
        // Rollback uploaded files to prevent orphaned storage objects
        await Promise.all([
          deleteTenantFile({
            tenantId,
            subfolder: `evidence/${inspectionId}`,
            fileName: path.basename(stored.originalFilePath),
          }).catch(() => {}),
          deleteTenantFile({
            tenantId,
            subfolder: `evidence/${inspectionId}`,
            fileName: path.basename(stored.watermarkedFilePath),
          }).catch(() => {}),
        ]);
        throw dbErr;
      }

      return { evidence };
    }
  );

  if ("error" in uploadResult) {
    return NextResponse.json({ error: uploadResult.error }, { status: uploadResult.status });
  }

  return NextResponse.json({ evidence: uploadResult.evidence }, { status: 201 });
}
