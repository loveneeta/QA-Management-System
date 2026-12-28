import { scopeReady } from "@/lib/scope/ready";
import { loadQualityRequirements } from "@/lib/qc/requirements";
import { tell } from "@/lib/notify";
import { packingAhead } from "@/lib/qc/route-progress";
import { loadLineProcess } from "@/lib/qc/line-process-db";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { recordAuditEvent } from "@/lib/audit";
import { invalidateTenantAggregate } from "@/lib/quality/cache";

const updateInspectionItemSchema = z.object({
  id: z.string().uuid(),
  reviewed: z.boolean().optional(),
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
                qi.notes, qi.submitted_at, qi.approved_at, qi.created_at, qi.updated_at, qi.quality_requirements,
                po.id AS order_id, po.order_number, po.priority AS order_priority,
                poi.id AS order_item_id, poi.batch_number, poi.ordered_quantity,
                p.id AS product_id, p.name AS product_name, p.sku, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.tolerance_mm, to_jsonb(p)->>'construction_specs' AS construction_specs, to_jsonb(po)->>'sales_order_number' AS sales_order_number,
                pd.id AS drawing_id, pd.drawing_number, pd.title AS drawing_title,
                pd.version AS drawing_version, pd.file_url AS drawing_url,
                pd.sha256_checksum AS drawing_checksum,
                pd.file_name AS drawing_file_name, pd.mime_type AS drawing_mime_type, pd.is_current AS drawing_is_current,
                qi.is_reinspection, qi.rework_order_id, qi.production_progress_pct,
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
                measured_value, nominal_value, tolerance_mm, unit, remarks, verified_at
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

      const process = ["inline", "midline", "final"].includes(header.stage)
        ? await loadLineProcess(client, session.user.tenantId!, header.order_item_id) : null;
      return {
        ...header,
        packing_ahead: header.stage === "final" && await packingAhead(client, session.user.tenantId!, header.order_item_id),
        process,
        items: itemsRes.rows,
        defects: defectsRes.rows,
      };
    }
  );

  if (!inspection) {
    return NextResponse.json({ error: "This inspection was not found, or it belongs to someone else." }, { status: 404 });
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
          `SELECT id, inspection_number, status, inspector_id, product_id, stage, quality_requirements, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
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
        if (["submitted", "under_review", "approved", "rework_required", "rejected", "cancelled"].includes(current.status)) {
          throw new Error(
            "IMMUTABLE:Submitted or decided inspection records cannot be modified directly. Submit an amendment request."
          );
        }

        if (items && items.length > 0) {
          if (new Set(items.map(i=>i.id)).size!==items.length) throw new Error("INVALID:Duplicate checklist item.");
          const updated=await client.query(`UPDATE qc_inspection_items q SET
            result=CASE WHEN q.item_type='measurement' AND (CASE WHEN x.has_measured THEN x.measured ELSE q.measured_value END) IS NOT NULL
              AND q.tolerance_mm IS NOT NULL AND q.nominal_value IS NOT NULL
              AND abs((CASE WHEN x.has_measured THEN x.measured ELSE q.measured_value END)-q.nominal_value)>q.tolerance_mm
              THEN 'fail' ELSE x.result END,
            measured_value=CASE WHEN x.has_measured THEN x.measured ELSE q.measured_value END, remarks=coalesce(x.remarks,q.remarks),
            verified_at=CASE WHEN x.reviewed THEN now()
              WHEN q.result IS DISTINCT FROM x.result OR (x.has_measured AND q.measured_value IS DISTINCT FROM x.measured)
              THEN NULL ELSE q.verified_at END
            FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,result text,measured numeric,has_measured boolean,remarks text,reviewed boolean)
            WHERE q.id=x.id AND q.inspection_id=$2 AND q.tenant_id=$3`,
            [JSON.stringify(items.map(i=>({id:i.id,result:i.result,measured:i.measuredValue??null,has_measured:i.measuredValue!==undefined,remarks:i.remarks||null,reviewed:i.reviewed===true}))),
              inspectionId,session.user.tenantId]);
          if (updated.rowCount!==items.length) throw new Error("INVALID:Checklist item does not belong to this inspection.");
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
          {
            const pending = await client.query(`SELECT count(*)::int AS count FROM qc_inspection_items
              WHERE tenant_id=$1 AND inspection_id=$2 AND
                (verified_at IS NULL OR (item_type='measurement' AND measured_value IS NULL))`,
              [session.user.tenantId,inspectionId]);
            if (pending.rows[0].count) throw new Error(`INVALID:${pending.rows[0].count} checklist items still need review or a measurement.`);
            const failed=await client.query(`SELECT count(DISTINCT piece_number)::int pieces,
              count(*) FILTER (WHERE nullif(trim(remarks),'') IS NULL)::int missing_notes
              FROM qc_inspection_items WHERE tenant_id=$1 AND inspection_id=$2 AND result='fail'`,
              [session.user.tenantId,inspectionId]);
            if (failed.rows[0].missing_notes) throw new Error("INVALID:Add notes to failed checklist items.");
            if (failed.rows[0].pieces>finalRework+finalRejected)
              throw new Error("INVALID:Failed pieces must be included in rework or rejected quantities.");
          }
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
          const requirements = current.quality_requirements ||
            await loadQualityRequirements(client,session.user.tenantId!,current.product_id,current.stage);
          const requiredPhotos = requirements.photos.filter((photo: {required:boolean}) => photo.required);
          if (requiredPhotos.length) {
            const captured = await client.query(
              `SELECT DISTINCT photo_category FROM qc_evidence WHERE tenant_id=$1 AND inspection_id=$2
               AND photo_category IS NOT NULL`, [session.user.tenantId,inspectionId]
            );
            const categories = new Set(captured.rows.map(row => row.photo_category));
            const missing = requiredPhotos.filter((row: {photo_code:string}) => !categories.has(row.photo_code));
            if (missing.length) throw new Error(`MISSING_EVIDENCE:Required photo categories missing: ${missing.map((row: {photo_code:string}) => row.photo_code).join(', ')}`);
          }
          const results = await client.query(
            'SELECT template_id,result FROM qc_test_results WHERE tenant_id=$1 AND inspection_id=$2',
            [session.user.tenantId,inspectionId]
          );
          const recorded = new Map(results.rows.map(row => [row.template_id,row.result]));
          const missingTests = requirements.tests.filter((test: {id:string;required:boolean}) =>
            test.required && (!recorded.has(test.id) || recorded.get(test.id) === 'na'));
          if (missingTests.length) throw new Error(`MISSING_EVIDENCE:Required product tests missing: ${missingTests.map((row: {test_code:string}) => row.test_code).join(', ')}`);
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

        // The clock starts when the work does, not when it was assigned.
        if (["draft", "assigned"].includes(current.status) && await scopeReady(client))
          await client.query("UPDATE qc_inspections SET started_at=coalesce(started_at,now()) WHERE tenant_id=$1 AND id=$2", [session.user.tenantId, inspectionId]);
        if (submit) await tell(client, session.user.tenantId!, session.user.userId, { roles: ["QA_MANAGER"] },
          `${current.inspection_number} is ready for your decision${finalRework + finalRejected ? `: ${finalRework} to repair, ${finalRejected} scrap` : ""}.`, { type: "inspection", id: inspectionId }, "submitted");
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
    invalidateTenantAggregate(session.user.tenantId, ["trends", "analytics", "productRates"]);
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
