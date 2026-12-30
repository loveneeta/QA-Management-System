import { readLogo } from "@/lib/company/logo";
import { storageLeft } from "@/lib/company/storage";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { REPAIR_PHOTO_STATUSES } from "@/lib/auth/inspection-scope";
import { recordAuditEvent } from "@/lib/audit";
import { processAndSaveEvidence, EvidenceValidationError } from "@/lib/evidence";
import { deleteTenantFile } from "@/lib/storage";
import path from "path";

const uploadEvidenceSchema = z.object({
  inspectionId: z.string().uuid(),
  pieceNumber: z.number().int().min(1).max(10000).nullable().optional(),
  defectId: z.string().uuid().nullable().optional(),
  inspectionItemId: z.string().uuid().nullable().optional(),
  reworkOrderId: z.string().uuid().nullable().optional(),
  evidenceType: z
    .enum(["inspection_photo", "defect_photo", "rework_before", "rework_after"])
    .default("inspection_photo"),
  photoCategory: z.string().trim().min(1).max(50).optional(),
  originalImageBase64: z.string().min(10),
  watermarkedImageBase64: z.string().nullable().optional(),
  fileName: z.string().max(180).optional(),
  deviceCapturedAt: z.string().datetime().optional(),
  cameraMetadata: z.record(z.string(), z.unknown()).optional(),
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

  // QA staff capture evidence. Whoever is assigned a repair may add photos of the finished work, and nothing else.
  const canCapture = session.user.isSuperAdmin || hasPermission(session.user.roleId, "evidence:capture");
  const repairOnly = !canCapture && hasPermission(session.user.roleId, "rework:update_assigned");
  if (!canCapture && !repairOnly) {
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
    reworkOrderId,
    evidenceType,
    photoCategory,
    originalImageBase64,
    watermarkedImageBase64,
    fileName,
    deviceCapturedAt: clientDeviceTime,
    cameraMetadata,
  } = parsed.data;

  if (repairOnly && (evidenceType !== "rework_after" || !reworkOrderId)) {
    return NextResponse.json({ error: "You can only add after-repair photos to repairs assigned to you." }, { status: 403 });
  }

  const deviceCapturedAt = clientDeviceTime || new Date().toISOString();

  const uploadResult = await withTenantContext(
    {
      tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify inspection belongs to current tenant and load metadata for authoritative watermark
      const inspRes = await client.query(
        `SELECT qi.id, qi.inspection_number, qi.stage, qi.status, qi.inspector_id, qi.order_id, qi.order_item_id,
                qi.product_id, qi.inspected_quantity, qi.quality_requirements, po.order_number, p.sku, p.name AS product_name,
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
      if (pieceNumber != null && pieceNumber > insp.inspected_quantity) {
        return { error: "Piece number exceeds the inspected quantity.", status: 400 };
      }
      if (inspectionItemId && !(await client.query(
        "SELECT 1 FROM qc_inspection_items WHERE tenant_id=$1 AND inspection_id=$2 AND id=$3",
        [tenantId,inspectionId,inspectionItemId]
      )).rowCount) return { error:"Inspection item does not belong to this inspection.", status:400 };
      if (repairOnly) {
        // Locked, so the repair cannot be reassigned or sent to reinspection while the photo is being saved.
        const repair = (await client.query(
          "SELECT assigned_to_user_id,rework_status,piece_number,defect_id FROM rework_orders WHERE tenant_id=$1 AND id=$2 AND original_inspection_id=$3 FOR UPDATE",
          [tenantId, reworkOrderId, inspectionId]
        )).rows[0];
        if (!repair || repair.assigned_to_user_id !== session.user.userId) {
          return { error: "You can only add after-repair photos to repairs assigned to you.", status: 403 };
        }
        if (!REPAIR_PHOTO_STATUSES.includes(repair.rework_status)) {
          return { error: "Start the repair before adding a photo. Photos close once reinspection begins.", status: 409 };
        }
        if ((pieceNumber ?? null) !== repair.piece_number || (defectId && defectId !== repair.defect_id) || inspectionItemId) {
          return { error: "This photo does not match the piece being repaired.", status: 400 };
        }
      }
      const canUploadAll = repairOnly || ["QA_MANAGER", "COMPANY_ADMIN"].includes(session.user.roleId);
      if (!canUploadAll && insp.inspector_id !== session.user.userId) {
        return { error: "This inspection is not assigned to you.", status: 403 };
      }
      if (["inspection_photo", "defect_photo"].includes(evidenceType) &&
          !["draft", "assigned", "in_progress"].includes(insp.status)) {
        return { error: "Submitted inspections cannot receive new inspection photographs.", status: 409 };
      }
      if (photoCategory) {
        if (insp.quality_requirements) {
          if (!insp.quality_requirements.photos.some((photo: {photo_code:string}) => photo.photo_code === photoCategory)
            && !["front","back","left","right","detail"].includes(photoCategory)) {
            return { error: "Photo category is not part of this inspection’s saved requirements.", status: 400 };
          }
        } else {
          const configured = await client.query(
            `SELECT 1 FROM qc_photo_templates t JOIN products p ON p.category_id=t.category_id AND p.tenant_id=t.tenant_id
             WHERE t.tenant_id=$1 AND p.id=$2 AND t.stage=$3 AND t.photo_code=$4 AND t.active
               AND NOT EXISTS(SELECT 1 FROM qc_photo_templates newer WHERE newer.tenant_id=t.tenant_id
                 AND newer.category_id=t.category_id AND newer.stage=t.stage
                 AND newer.photo_code=t.photo_code AND newer.version>t.version)`,
            [tenantId, insp.product_id, insp.stage, photoCategory]
          );
          if (!configured.rowCount) return { error: "Photo category is not configured for this product and stage.", status: 400 };
        }
      }

      // 2. BUG-005 FIX: Fail closed if defectId does not belong to (tenantId, inspectionId)
      let defectCode: string | null = null;
      if (defectId) {
        const defectRes = await client.query(
          `SELECT defect_code FROM qc_defects WHERE tenant_id = $1 AND id = $2 AND inspection_id = $3`,
          [tenantId, defectId, inspectionId]
        );
        if (defectRes.rows.length === 0) {
          return { error: "Invalid defectId: defect not found on this inspection.", status: 400 };
        }
        defectCode = defectRes.rows[0].defect_code;
      }

      // 3. BUG-005 FIX: Fail closed if reworkOrderId does not belong to tenantId
      if (reworkOrderId) {
          const rwRes = await client.query(
          `SELECT id FROM rework_orders WHERE tenant_id = $1 AND id = $2 AND (original_inspection_id=$3 OR reinspection_id=$3)`,
          [tenantId, reworkOrderId, inspectionId]
        );
        if (rwRes.rows.length === 0) {
          return { error: "Invalid reworkOrderId: rework order not found in this company.", status: 400 };
        }
      }

      const room = await storageLeft(client, tenantId);
      if (room !== null && room < originalImageBase64.length * 0.75)
        return { error: "Your company's photo storage is full. Ask the platform administrator for more space.", status: 507 };

      // 4. Validate, decode, hash, watermark server-side, generate WebP derivatives & persist
      let stored;
      try {
        stored = await processAndSaveEvidence({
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
          stage: insp.stage,
          companyLogo: await readLogo(tenantId),
          defectCode,
          cameraMetadata,
        });
      } catch (err) {
        if (err instanceof EvidenceValidationError) {
          return { error: err.message, status: err.status };
        }
        throw err;
      }

      // 5. Duplicate detection within tenant by server-computed SHA-256 original hash
      const dupRes = await client.query(
        `SELECT id FROM qc_evidence WHERE tenant_id = $1 AND sha256_original = $2 LIMIT 1`,
        [tenantId, stored.sha256Original]
      );
      const isDuplicate = (dupRes.rowCount || 0) > 0;
      const duplicateOfEvidenceId = isDuplicate ? dupRes.rows[0].id : null;

      // 6. Insert into qc_evidence under RLS & record audit log (with storage rollback protection)
      let evidence;
      try {
        const insertRes = await client.query(
          `INSERT INTO qc_evidence (
            id, tenant_id, inspection_id, order_id, order_item_id, piece_number,
            defect_id, inspection_item_id, rework_order_id, evidence_type,
            original_file_path, watermarked_file_path, derivative_file_path, thumbnail_file_path,
            file_name, file_size_bytes, mime_type, image_width, image_height,
            sha256_original, sha256_watermarked, sha256_derivative,
            device_captured_at, server_received_at, created_by, watermark_text_burned,
            watermark_source, is_duplicate, duplicate_of_evidence_id, metadata, photo_category
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10,
            $11, $12, $13, $14,
            $15, $16, $17, $18, $19,
            $20, $21, $22,
            $23, $24, $25, $26,
            $27, $28, $29, $30, $31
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
            reworkOrderId || null,
            evidenceType,
            stored.originalFilePath,
            stored.watermarkedFilePath,
            stored.derivativeFilePath,
            stored.thumbnailFilePath,
            stored.fileName,
            stored.fileSizeBytes,
            stored.mimeType,
            stored.imageWidth,
            stored.imageHeight,
            stored.sha256Original,
            stored.sha256Watermarked,
            stored.sha256Derivative,
            stored.deviceCapturedAt,
            stored.serverReceivedAt,
            session.user.userId,
            stored.watermarkTextBurned,
            stored.watermarkSource,
            isDuplicate,
            duplicateOfEvidenceId,
            JSON.stringify({
              ...(cameraMetadata || {}),
              clientWatermarkIgnored: Boolean(watermarkedImageBase64),
            }),
            photoCategory || null,
          ]
        );
        evidence = insertRes.rows[0];
      } catch (dbErr) {
        const subfolder = `evidence/${inspectionId}`;
        for (const p of [
          stored.originalFilePath,
          stored.watermarkedFilePath,
          stored.derivativeFilePath,
          stored.thumbnailFilePath,
        ]) {
          await deleteTenantFile({ tenantId, subfolder, fileName: path.basename(p) }).catch(() => {});
        }
        throw dbErr;
      }

      await recordAuditEvent({
        tenantId,
        userId: session.user.userId,
        actorRole: session.user.roleId,
        action: "EVIDENCE_UPLOADED",
        entityType: "qc_evidence",
        entityId: evidence.id,
        changes: {
          inspectionId,
          pieceNumber,
          defectId,
          reworkOrderId,
          evidenceType,
          mimeType: stored.mimeType,
          imageWidth: stored.imageWidth,
          imageHeight: stored.imageHeight,
          sha256Original: stored.sha256Original,
          watermarkSource: stored.watermarkSource,
          isDuplicate,
          duplicateOfEvidenceId,
        },
      });

      return { evidence, status: 201 };
    }
  );

  if ("error" in uploadResult) {
    return NextResponse.json({ error: uploadResult.error }, { status: uploadResult.status });
  }

  return NextResponse.json(
    { success: true, evidence: uploadResult.evidence },
    { status: 201 }
  );
}
