import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const updateInspectionItemSchema = z.object({
  id: z.string().uuid(),
  result: z.enum(["pass", "fail", "na"]),
  measuredValue: z.number().nullable().optional(),
  remarks: z.string().nullable().optional(),
});

const defectInputSchema = z.object({
  pieceNumber: z.number().int().min(1).max(10000),
  defectCode: z.string().min(2).max(50),
  defectCategory: z.string().min(2).max(100),
  severity: z.enum(["minor", "major", "critical"]).default("minor"),
  description: z.string().min(2),
  actionRecommended: z.enum(["rework", "scrap_reject", "concession"]).default("rework"),
  cadX: z.number().nullable().optional(),
  cadY: z.number().nullable().optional(),
});

const updateInspectionSchema = z.object({
  items: z.array(updateInspectionItemSchema).optional(),
  defects: z.array(defectInputSchema).optional(),
  acceptedQuantity: z.number().int().min(0).max(10000).optional(),
  reworkQuantity: z.number().int().min(0).max(10000).optional(),
  rejectedQuantity: z.number().int().min(0).max(10000).optional(),
  notes: z.string().optional(),
  submit: z.boolean().default(false),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const inspection = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Fetch Inspection Header
      const headerRes = await client.query(
        `SELECT qi.id, qi.stage, qi.inspection_number, qi.status,
                qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
                qi.notes, qi.submitted_at, qi.approved_at, qi.created_at, qi.updated_at,
                po.id AS order_id, po.order_number, po.priority AS order_priority,
                poi.id AS order_item_id, poi.batch_number, poi.ordered_quantity,
                p.id AS product_id, p.name AS product_name, p.sku, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.tolerance_mm,
                pd.id AS drawing_id, pd.drawing_number, pd.title AS drawing_title,
                pd.version AS drawing_version, pd.file_url AS drawing_url,
                pd.sha256_checksum AS drawing_checksum,
                u.id AS inspector_id, u.full_name AS inspector_name, u.email AS inspector_email,
                approver.id AS approved_by_id, approver.full_name AS approved_by_name,
                ff.name AS floor_name, ff.code AS floor_code
         FROM qc_inspections qi
         JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
         JOIN production_order_items poi ON poi.id = qi.order_item_id AND poi.tenant_id = qi.tenant_id
         JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
         LEFT JOIN product_drawings pd ON pd.id = qi.drawing_id AND pd.tenant_id = qi.tenant_id
         LEFT JOIN users u ON u.id = qi.inspector_id
         LEFT JOIN users approver ON approver.id = qi.approved_by
         LEFT JOIN factory_floors ff ON ff.id = qi.floor_id AND ff.tenant_id = qi.tenant_id
         WHERE qi.tenant_id = $1 AND qi.id = $2`,
        [session.user.tenantId, inspectionId]
      );

      if (headerRes.rows.length === 0) {
        return null;
      }
      const header = headerRes.rows[0];

      // 2. Fetch Inspection Checklist & Measurement Items
      const itemsRes = await client.query(
        `SELECT id, piece_number, item_name, item_type, result,
                measured_value, nominal_value, tolerance_mm, unit, remarks
         FROM qc_inspection_items
         WHERE tenant_id = $1 AND inspection_id = $2
         ORDER BY piece_number ASC, created_at ASC`,
        [session.user.tenantId, inspectionId]
      );

      // 3. Fetch Defects & CAD Annotations
      const defectsRes = await client.query(
        `SELECT id, piece_number, defect_code, defect_category, severity,
                description, action_recommended, cad_x, cad_y, created_at
         FROM qc_defects
         WHERE tenant_id = $1 AND inspection_id = $2
         ORDER BY piece_number ASC, created_at ASC`,
        [session.user.tenantId, inspectionId]
      );

      return {
        ...header,
        items: itemsRes.rows,
        defects: defectsRes.rows,
      };
    }
  );

  if (!inspection) {
    return NextResponse.json({ error: "Inspection not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ success: true, inspection });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateInspectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { items, defects, acceptedQuantity, reworkQuantity, rejectedQuantity, notes, submit } = parsed.data;

  const result = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Fetch current inspection
      const inspCheck = await client.query(
        `SELECT id, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
         FROM qc_inspections
         WHERE id = $1 AND tenant_id = $2`,
        [inspectionId, session.user.tenantId]
      );

      if (inspCheck.rows.length === 0) {
        throw new Error("Inspection not found in this company.");
      }
      const current = inspCheck.rows[0];

      // Block modification of already approved or rejected inspections
      if (current.status === "approved" || current.status === "rejected") {
        throw new Error("Immutable record: Approved or rejected inspection records cannot be modified.");
      }

      // 2. Update Checklist / Measurement Items
      if (items && items.length > 0) {
        for (const it of items) {
          // Automatic tolerance check: If measured value deviates beyond tolerance, mark as fail
          await client.query(
            `UPDATE qc_inspection_items
             SET result = CASE 
                            WHEN item_type = 'measurement' AND measured_value IS NOT NULL AND tolerance_mm IS NOT NULL AND nominal_value IS NOT NULL
                                 AND ABS($1 - nominal_value) > tolerance_mm THEN 'fail'
                            ELSE $2
                          END,
                 measured_value = COALESCE($1, measured_value),
                 remarks = COALESCE($3, remarks)
             WHERE id = $4 AND inspection_id = $5 AND tenant_id = $6`,
            [it.measuredValue ?? null, it.result, it.remarks || null, it.id, inspectionId, session.user.tenantId]
          );
        }
      }

      // 3. Replace or Insert Defects
      if (defects !== undefined) {
        // Clear previous draft defects for this inspection
        await client.query(
          "DELETE FROM qc_defects WHERE inspection_id = $1 AND tenant_id = $2",
          [inspectionId, session.user.tenantId]
        );

        for (const def of defects) {
          await client.query(
            `INSERT INTO qc_defects (
               tenant_id, inspection_id, piece_number, defect_code, defect_category,
               severity, description, action_recommended, cad_x, cad_y
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              session.user.tenantId,
              inspectionId,
              def.pieceNumber,
              def.defectCode.toUpperCase(),
              def.defectCategory,
              def.severity,
              def.description,
              def.actionRecommended,
              def.cadX || null,
              def.cadY || null,
            ]
          );
        }
      }

      // 4. Calculate Quantities & Invariant Check
      const finalAccepted = acceptedQuantity !== undefined ? acceptedQuantity : current.accepted_quantity;
      const finalRework = reworkQuantity !== undefined ? reworkQuantity : current.rework_quantity;
      const finalRejected = rejectedQuantity !== undefined ? rejectedQuantity : current.rejected_quantity;

      if (submit) {
        // QUANTITY INVARIANT: accepted + rework + rejected == inspected_quantity (5)
        const total = finalAccepted + finalRework + finalRejected;
        if (total !== current.inspected_quantity) {
          throw new Error(
            `Quantity Invariant Violation: accepted (${finalAccepted}) + rework (${finalRework}) + rejected (${finalRejected}) = ${total}, must equal inspected pieces (${current.inspected_quantity}).`
          );
        }
      }

      const nextStatus = submit ? "submitted" : "in_progress";
      const submittedAt = submit ? new Date() : null;

      const updateRes = await client.query(
        `UPDATE qc_inspections
         SET accepted_quantity = $1,
             rework_quantity = $2,
             rejected_quantity = $3,
             notes = COALESCE($4, notes),
             status = $5,
             submitted_at = CASE WHEN $6::timestamptz IS NOT NULL THEN $6::timestamptz ELSE submitted_at END,
             updated_at = NOW()
         WHERE id = $7 AND tenant_id = $8
         RETURNING id, inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at, updated_at`,
        [
          finalAccepted,
          finalRework,
          finalRejected,
          notes || null,
          nextStatus,
          submittedAt,
          inspectionId,
          session.user.tenantId,
        ]
      );

      return updateRes.rows[0];
    }
  );

  if (submit) {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "INSPECTION_SUBMITTED",
      entityType: "qc_inspection",
      entityId: inspectionId,
      changes: {
        acceptedQuantity: result.accepted_quantity,
        reworkQuantity: result.rework_quantity,
        rejectedQuantity: result.rejected_quantity,
      },
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
    });
  }

  return NextResponse.json({ success: true, inspection: result });
}
