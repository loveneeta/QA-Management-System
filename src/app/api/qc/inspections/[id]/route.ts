import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { recordAuditEvent } from "@/lib/audit";

const updateInspectionItemSchema = z.object({
  id: z.string().uuid(),
  result: z.enum(["pass", "fail", "na"]),
  measuredValue: z.number().nullable().optional(),
  remarks: z.string().nullable().optional(),
});

const defectInputSchema = z.object({
  id: z.string().uuid().optional(),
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
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspection ID." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // BUG-007 FIX: Enforce RBAC read permission (blocks EMPLOYEE_REPORTER / INTEGRATION_SERVICE)
  const canReadAll =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");
  const canReadAssigned = hasPermission(session.user.roleId, "qc:read_assigned");

  if (!canReadAll && !canReadAssigned) {
    return NextResponse.json(
      { error: "Forbidden: You lack permission to view inspection details." },
      { status: 403 }
    );
  }

  const inspection = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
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
         WHERE qi.tenant_id = $1 AND qi.id = $2
         ${canReadAll ? "" : `AND ${assignedInspectionScope(session.user.roleId, 3)}`}`,
        canReadAll ? [session.user.tenantId, inspectionId] : [session.user.tenantId, inspectionId, session.user.userId]
      );

      if (headerRes.rows.length === 0) {
        return null;
      }
      const header = headerRes.rows[0];

      const itemsRes = await client.query(
        `SELECT id, piece_number, item_name, item_type, result,
                measured_value, nominal_value, tolerance_mm, unit, remarks
         FROM qc_inspection_items
         WHERE tenant_id = $1 AND inspection_id = $2
         ORDER BY piece_number ASC, created_at ASC`,
        [session.user.tenantId, inspectionId]
      );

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
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspection ID." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // BUG-007 FIX: Explicit RBAC permission check on PATCH
  const canUpdate =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:update_all") ||
    hasPermission(session.user.roleId, "qc:update_assigned");
  if (!canUpdate) {
    return NextResponse.json(
      { error: "Forbidden: You lack permission to modify inspections." },
      { status: 403 }
    );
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

  let result;
  try {
    result = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const inspCheck = await client.query(
          `SELECT id, status, inspector_id, product_id, stage, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
           FROM qc_inspections
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [inspectionId, session.user.tenantId]
        );

        if (inspCheck.rows.length === 0) {
          throw new Error("NOT_FOUND:Inspection not found in this company.");
        }
        const current = inspCheck.rows[0];
        const canUpdateAll = hasPermission(session.user.roleId, "qc:update_all") || session.user.isSuperAdmin;
        if (!canUpdateAll && current.inspector_id !== session.user.userId) {
          throw new Error("FORBIDDEN:This inspection is not assigned to you.");
        }

        // Block modification of submitted, under_review, approved, rework_required, or rejected inspections
        if (["submitted", "under_review", "approved", "rework_required", "rejected"].includes(current.status)) {
          throw new Error(
            "IMMUTABLE:Submitted or decided inspection records cannot be modified directly. Submit an amendment request."
          );
        }

        if (items && items.length > 0) {
          for (const it of items) {
            await client.query(
              `UPDATE qc_inspection_items
               SET result = CASE 
                              WHEN item_type = 'measurement' AND $1::numeric IS NOT NULL AND tolerance_mm IS NOT NULL AND nominal_value IS NOT NULL
                                   AND ABS($1::numeric - nominal_value) > tolerance_mm THEN 'fail'
                              ELSE $2
                            END,
                   measured_value = COALESCE($1, measured_value),
                   remarks = COALESCE($3, remarks)
               WHERE id = $4 AND inspection_id = $5 AND tenant_id = $6`,
              [it.measuredValue ?? null, it.result, it.remarks || null, it.id, inspectionId, session.user.tenantId]
            );
          }
        }

        if (defects !== undefined) {
          const retained=defects.flatMap(d=>d.id?[d.id]:[]);
          const existing=await client.query("SELECT id FROM qc_defects WHERE inspection_id=$1 AND tenant_id=$2",[inspectionId,session.user.tenantId]);
          const ids=new Set(existing.rows.map(r=>r.id));
          if (new Set(retained).size!==retained.length || retained.some(id=>!ids.has(id))) {
            throw new Error("INVALID:Invalid or duplicate defect reference.");
          }
          const removed=existing.rows.map(r=>r.id).filter(id=>!retained.includes(id));
          if (removed.length) {
            const linked=await client.query(
              `SELECT 1 FROM qc_evidence WHERE tenant_id=$1 AND defect_id=ANY($2::uuid[])
               UNION ALL SELECT 1 FROM rework_orders WHERE tenant_id=$1 AND defect_id=ANY($2::uuid[])
               UNION ALL SELECT 1 FROM qc_rejections WHERE tenant_id=$1 AND defect_id=ANY($2::uuid[]) LIMIT 1`,
              [session.user.tenantId,removed]
            );
            if(linked.rowCount) throw new Error("INVALID:A defect linked to evidence or a disposition cannot be removed.");
            await client.query("DELETE FROM qc_defects WHERE inspection_id=$1 AND tenant_id=$2 AND id=ANY($3::uuid[])",
              [inspectionId,session.user.tenantId,removed]);
          }

          for (const def of defects) {
            if(def.pieceNumber>current.inspected_quantity) throw new Error("INVALID:Defect piece exceeds inspected quantity.");
            if(def.id) {
              await client.query(
                `UPDATE qc_defects SET piece_number=$1,defect_code=$2,defect_category=$3,severity=$4,
                  description=$5,action_recommended=$6,cad_x=$7,cad_y=$8
                  WHERE id=$9 AND inspection_id=$10 AND tenant_id=$11`,
                [def.pieceNumber,def.defectCode.toUpperCase(),def.defectCategory,def.severity,def.description,
                  def.actionRecommended,def.cadX??null,def.cadY??null,def.id,inspectionId,session.user.tenantId]
              );
              continue;
            }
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
                def.cadX ?? null,
                def.cadY ?? null,
              ]
            );
          }
        }

        const finalAccepted = acceptedQuantity !== undefined ? acceptedQuantity : current.accepted_quantity;
        const finalRework = reworkQuantity !== undefined ? reworkQuantity : current.rework_quantity;
        const finalRejected = rejectedQuantity !== undefined ? rejectedQuantity : current.rejected_quantity;

        if (submit) {
          const total = finalAccepted + finalRework + finalRejected;
          if (total !== current.inspected_quantity) {
            throw new Error(
              `INVALID:Quantity Invariant Violation: accepted (${finalAccepted}) + rework (${finalRework}) + rejected (${finalRejected}) = ${total}, must equal inspected pieces (${current.inspected_quantity}).`
            );
          }
          const evidence = await client.query(
            `SELECT count(*)::int total,
              count(*) FILTER (WHERE evidence_type='defect_photo')::int defects
             FROM qc_evidence WHERE tenant_id=$1 AND inspection_id=$2
               AND evidence_type IN ('inspection_photo','defect_photo')`,
            [session.user.tenantId, inspectionId]
          );
          if (evidence.rows[0].total < 1) throw new Error("MISSING_EVIDENCE:At least one uploaded inspection photo is required.");
          if (finalRework + finalRejected > 0 && evidence.rows[0].defects < 1) {
            throw new Error("MISSING_EVIDENCE:Rework or rejection requires a defect photo.");
          }
          const requiredPhotos = await client.query(
            `SELECT photo_code FROM (SELECT DISTINCT ON (t.photo_code) t.photo_code,t.required,t.active
              FROM qc_photo_templates t JOIN products p ON p.category_id=t.category_id AND p.tenant_id=t.tenant_id
              WHERE t.tenant_id=$1 AND p.id=$2 AND t.stage=$3 ORDER BY t.photo_code,t.version DESC) latest
             WHERE required AND active`, [session.user.tenantId,current.product_id,current.stage]
          );
          if (requiredPhotos.rowCount) {
            const captured = await client.query(
              `SELECT DISTINCT photo_category FROM qc_evidence WHERE tenant_id=$1 AND inspection_id=$2
               AND photo_category IS NOT NULL`, [session.user.tenantId,inspectionId]
            );
            const categories = new Set(captured.rows.map(row => row.photo_category));
            const missing = requiredPhotos.rows.filter(row => !categories.has(row.photo_code));
            if (missing.length) throw new Error(`MISSING_EVIDENCE:Required photo categories missing: ${missing.map(row => row.photo_code).join(', ')}`);
          }
          const requiredTests = await client.query(
            `SELECT t.test_code,r.id result_id,r.result FROM
              (SELECT DISTINCT ON (template.test_code) template.id,template.test_code,template.required,template.published
               FROM qc_test_templates template JOIN products p ON p.category_id=template.category_id AND p.tenant_id=template.tenant_id
               WHERE template.tenant_id=$1 AND p.id=$2 AND template.stage=$3
               ORDER BY template.test_code,template.version DESC) t
             LEFT JOIN qc_product_test_configs cfg ON cfg.tenant_id=$1 AND cfg.product_id=$2 AND cfg.template_id=t.id
             LEFT JOIN qc_test_results r ON r.tenant_id=$1 AND r.inspection_id=$4 AND r.template_id=t.id
             WHERE t.required AND t.published AND coalesce(cfg.enabled,true)`,
            [session.user.tenantId,current.product_id,current.stage,inspectionId]
          );
          const missingTests = requiredTests.rows.filter(row => !row.result_id || row.result === 'na');
          if (missingTests.length) throw new Error(`MISSING_EVIDENCE:Required product tests missing: ${missingTests.map(row => row.test_code).join(', ')}`);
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update inspection.";
    if (msg.startsWith("NOT_FOUND:")) return NextResponse.json({ error: msg.slice(10) }, { status: 404 });
    if (msg.startsWith("IMMUTABLE:")) return NextResponse.json({ error: msg.slice(10) }, { status: 409 });
    if (msg.startsWith("INVALID:")) return NextResponse.json({ error: msg.slice(8) }, { status: 400 });
    if (msg.startsWith("FORBIDDEN:")) return NextResponse.json({ error: msg.slice(10) }, { status: 403 });
    if (msg.startsWith("MISSING_EVIDENCE:")) return NextResponse.json({ error: msg.slice(17) }, { status: 422 });
    throw err;
  }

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
      ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1",
    });
  }

  return NextResponse.json({ success: true, inspection: result });
}
