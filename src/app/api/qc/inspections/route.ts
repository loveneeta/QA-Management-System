import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";
import { loadQualityRequirements } from "@/lib/qc/requirements";

const createInspectionSchema = z.object({
  stage: z.enum(["raw_material", "component", "white_goods", "inline", "midline", "final"]).default("inline"),
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  floorId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  samplingRuleType: z.enum(["fixed_quantity", "percentage", "batch", "milestone", "manual"]).optional(),
  samplingRuleId: z.string().uuid().optional(),
  samplingReason: z.string().optional(),
  inspectedQuantity: z.number().int().min(1).max(10000).optional(),
  productionProgressPct: z.number().int().min(0).max(100).optional(),
  polishingSequenceId: z.string().uuid().optional(),
  notes: z.string().optional(),
});
class InspectionInputError extends Error {}

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }
  const canReadAll = session.user.isSuperAdmin || hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all") || hasPermission(session.user.roleId, "reports:read_all");
  if (!canReadAll && !hasPermission(session.user.roleId, "qc:read_assigned")) {
    return NextResponse.json({ error: "Your role cannot view inspections." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const stage = searchParams.get("stage");
  const status = searchParams.get("status");

  const inspections = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT qi.id, qi.stage, qi.inspection_number, qi.status,
               qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
               qi.sampling_rule_type, qi.sampling_reason, qi.production_progress_pct, qi.polishing_sequence_id,
               qi.submitted_at, qi.approved_at, qi.created_at,
               po.id AS order_id, po.order_number,
               poi.id AS order_item_id, poi.batch_number, poi.ordered_quantity,
               p.id AS product_id, p.name AS product_name, p.sku, p.tolerance_mm,
               pd.drawing_number, pd.version AS drawing_version,
               u.full_name AS inspector_name,
               approver.full_name AS approved_by_name,
               ff.name AS floor_name, ff.code AS floor_code,
               sr.name AS sampling_rule_name,
               COUNT(DISTINCT qd.id)::int AS defect_count
        FROM qc_inspections qi
        JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
        JOIN production_order_items poi ON poi.id = qi.order_item_id AND poi.tenant_id = qi.tenant_id
        JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
        LEFT JOIN product_drawings pd ON pd.id = qi.drawing_id AND pd.tenant_id = qi.tenant_id
        LEFT JOIN users u ON u.id = qi.inspector_id
        LEFT JOIN users approver ON approver.id = qi.approved_by
        LEFT JOIN factory_floors ff ON ff.id = qi.floor_id AND ff.tenant_id = qi.tenant_id
        LEFT JOIN qc_defects qd ON qd.inspection_id = qi.id AND qd.tenant_id = qi.tenant_id
        LEFT JOIN qc_sampling_rules sr ON sr.id = qi.sampling_rule_id AND sr.tenant_id = qi.tenant_id
        WHERE qi.tenant_id = $1
      `;
      const params: unknown[] = [session.user.tenantId];
      if (!canReadAll) {
        params.push(session.user.userId);
        query += ` AND ${assignedInspectionScope(session.user.roleId, params.length)}`;
      }

      if (stage && stage !== "ALL") {
        params.push(stage);
        query += ` AND qi.stage = $${params.length}`;
      } else if (!stage) {
        params.push("inline");
        query += ` AND qi.stage = $${params.length}`;
      }

      if (status) {
        params.push(status);
        query += ` AND qi.status = $${params.length}`;
      }

      query += `
        GROUP BY qi.id, qi.stage, qi.inspection_number, qi.status,
                 qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
                 qi.sampling_rule_type, qi.sampling_reason, qi.production_progress_pct, qi.polishing_sequence_id,
                 qi.submitted_at, qi.approved_at, qi.created_at,
                 po.id, po.order_number, poi.id, poi.batch_number, poi.ordered_quantity,
                 p.id, p.name, p.sku, p.tolerance_mm,
                 pd.drawing_number, pd.version, u.full_name, approver.full_name, ff.name, ff.code, sr.name
        ORDER BY qi.created_at DESC
      `;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, inspections });
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // Permission check
  const allowed =
    hasPermission(session.user.roleId, "qc:create") ||
    hasPermission(session.user.roleId, "qc:create_assigned") ||
    session.user.isSuperAdmin;

  if (!allowed) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to create inspection." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createInspectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const {
    stage,
    orderId,
    orderItemId,
    floorId,
    departmentId,
    samplingRuleType: inputRuleType,
    samplingRuleId,
    samplingReason,
    inspectedQuantity: inputQty,
    productionProgressPct,
    polishingSequenceId,
    notes,
  } = parsed.data;

  // Validation: Manual sampling rule strictly requires a recorded reason justification (PRD 7.3)
  if (stage === "midline" && inputRuleType === "manual") {
    if (!samplingReason || samplingReason.trim().length === 0) {
      return NextResponse.json(
        { error: "Mandatory requirement: Manual sampling quantity requires a recorded reason justification." },
        { status: 400 }
      );
    }
  }

  try {
    const inspection = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Verify order & order item belong to tenant
        const itemRes = await client.query(
          `SELECT poi.id, poi.product_id, poi.batch_number, poi.ordered_quantity, poi.status AS item_status,
                  po.order_number, po.status AS order_status,
                  p.sku, p.name AS product_name, p.tolerance_mm, p.category_id,
                  p.length_mm, p.width_mm, p.height_mm
           FROM production_order_items poi
           JOIN production_orders po ON po.id = poi.order_id AND po.tenant_id = poi.tenant_id
           JOIN products p ON p.id = poi.product_id AND p.tenant_id = poi.tenant_id
           WHERE poi.id = $1 AND poi.order_id = $2 AND poi.tenant_id = $3`,
          [orderItemId, orderId, session.user.tenantId]
        );

        if (itemRes.rows.length === 0) {
          throw new Error("Specified order item does not belong to this company.");
        }
        const itemData = itemRes.rows[0];

        // 2. Fetch current CAD drawing snapshot for this product
        const dwgRes = await client.query(
          `SELECT id, version, drawing_number FROM product_drawings
           WHERE product_id = $1 AND tenant_id = $2 AND is_current = true
           ORDER BY created_at DESC LIMIT 1`,
          [itemData.product_id, session.user.tenantId]
        );
        const drawingId = dwgRes.rows[0]?.id || null;

        // Resolve the sample from the selected rule or the quantity explicitly entered.
        let effectiveQty: number;
        let ruleType = inputRuleType || "fixed_quantity";
        if (stage === "inline") {
          effectiveQty = 5;
          ruleType = "fixed_quantity";
        } else if (samplingRuleId) {
          const rules = await client.query(
            "SELECT * FROM qc_sampling_rules WHERE id=$1 AND tenant_id=$2 AND stage=$3",
            [samplingRuleId, session.user.tenantId, stage]
          );
          if (!rules.rowCount) throw new InspectionInputError("Select a sampling rule for this stage.");
          const rule = rules.rows[0];
          ruleType = rule.rule_type;
          if (ruleType === "fixed_quantity") effectiveQty = Number(rule.fixed_quantity);
          else if (ruleType === "percentage") effectiveQty = Math.ceil(itemData.ordered_quantity * Number(rule.percentage) / 100);
          else if (ruleType === "batch") effectiveQty = Number(rule.batch_sample_size);
          else if (ruleType === "milestone") effectiveQty = Math.ceil(itemData.ordered_quantity * Number(rule.milestone_percentage) / 100);
          else {
            if (!samplingReason?.trim()) throw new InspectionInputError("Provide a reason for manual sampling.");
            effectiveQty = inputQty || 0;
          }
        } else {
          if (ruleType === "manual" && !samplingReason?.trim()) throw new InspectionInputError("Provide a reason for manual sampling.");
          effectiveQty = inputQty || 0;
        }

        if (!Number.isInteger(effectiveQty) || effectiveQty < 1 || effectiveQty > 10000 || effectiveQty > itemData.ordered_quantity) {
          throw new InspectionInputError("Sample quantity must be between 1 and the ordered quantity, up to 10000.");
        }
        if (floorId && !(await client.query("SELECT 1 FROM factory_floors WHERE id=$1 AND tenant_id=$2 AND status='active'", [floorId,session.user.tenantId])).rowCount) {
          throw new InspectionInputError("Choose an active floor in this company.");
        }
        if (departmentId && !(await client.query("SELECT 1 FROM factory_departments WHERE id=$1 AND tenant_id=$2 AND ($3::uuid IS NULL OR floor_id=$3)", [departmentId,session.user.tenantId,floorId||null])).rowCount) {
          throw new InspectionInputError("Choose a department in this company and floor.");
        }
        // 4. Generate unique inspection number
        await lockNumberSequence(client, session.user.tenantId!, "inspections");
        const countRes = await client.query(
          `SELECT COALESCE(MAX(substring(inspection_number from '([0-9]+)$')::bigint),0)::text AS count FROM qc_inspections WHERE tenant_id = $1`,
          [session.user.tenantId]
        );
        const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
        const prefixMap: Record<string, string> = {
          raw_material: "QC-RAW",
          component: "QC-CMP",
          white_goods: "QC-WHG",
          inline: "QC-INL",
          midline: "QC-MID",
          final: "QC-FIN",
        };
        const prefix = prefixMap[stage] || "QC-INL";
        const inspectionNumber = `${prefix}-${new Date().getFullYear()}-${seq}`;

        const stageNameMap: Record<string, string> = {
          raw_material: "Raw Material QC",
          component: "Component QC",
          white_goods: "White Goods QC",
          inline: "Inline QC",
          midline: "Midline QC",
          final: "Final QC",
        };
        const stageLabel = stageNameMap[stage] || "QC Inspection";

        // 5. Create inspection header
        const inspRes = await client.query(
          `INSERT INTO qc_inspections (
             tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
             inspector_id, floor_id, department_id, inspection_number, status,
             inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
             sampling_rule_type, sampling_rule_id, sampling_reason, production_progress_pct,
             polishing_sequence_id, notes
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10, 'in_progress',
             $11, 0, 0, 0,
             $12, $13, $14, $15,
             $16, $17
           )
           RETURNING id, inspection_number, stage, status, inspected_quantity, created_at`,
          [
            session.user.tenantId,
            stage,
            orderId,
            orderItemId,
            itemData.product_id,
            drawingId,
            session.user.userId,
            floorId || null,
            departmentId || null,
            inspectionNumber,
            effectiveQty,
            ruleType,
            samplingRuleId || null,
            samplingReason || null,
            productionProgressPct ?? null,
            polishingSequenceId || null,
            notes || `${stageLabel} for ${itemData.sku} (${itemData.order_number})`,
          ]
        );
        const createdInsp = inspRes.rows[0];
        const requirements = await loadQualityRequirements(client, session.user.tenantId!, itemData.product_id, stage);
        await client.query(
          "UPDATE qc_inspections SET quality_requirements=$1::jsonb WHERE tenant_id=$2 AND id=$3",
          [JSON.stringify(requirements), session.user.tenantId, createdInsp.id],
        );

        // 6. Build checklist items
        interface TemplateChecklistItem {
          id: string;
          name: string;
          type: string;
          unit?: string;
          nominalMm?: number;
          toleranceMm?: number;
        }

        const dimensions: TemplateChecklistItem[] = [
          ["length", itemData.length_mm], ["width", itemData.width_mm], ["height", itemData.height_mm]
        ].filter(([,value])=>value != null && Number(value)>0).map(([key,value])=>({
          id: "dim-"+key, name: "Overall "+String(key).replace(/^./,c=>c.toUpperCase())+" Dimension",
          type: "measurement", unit: "mm", nominalMm: Number(value),
          toleranceMm: itemData.tolerance_mm == null ? undefined : Number(itemData.tolerance_mm),
        }));
        const baseline: TemplateChecklistItem[] = [
          ...dimensions,
          {
            id: "chk-joint",
            name: "Mortise & Tenon Joint Fit & Structural Flushness",
            type: "checklist",
          },
          {
            id: "chk-surface",
            name: "Surface Finish & Sanding Smoothness",
            type: "checklist",
          },
          {
            id: "chk-color",
            name: "Colour Consistency & Stain Uniformity",
            type: "checklist",
          },
          {
            id: "chk-hardware",
            name: "Hardware Alignment & Fastener Torque",
            type: "checklist",
          },
        ];

        // 7. If Polishing Sequence configured, append configurable polishing checkpoints (PRD 7.4)
        const itemsToInsert: TemplateChecklistItem[] = requirements.checklist
          ? requirements.checklist.items.map((item: {name:string;type:string;unit?:string;nominal?:number;tolerance?:number}, index:number) => ({
              id: "configured-"+index, name:item.name, type:item.type, unit:item.unit,
              nominalMm:item.nominal, toleranceMm:item.tolerance,
            }))
          : baseline;
        if (!requirements.checklist && (polishingSequenceId || stage === "midline")) {
          const seqRes = await client.query(
            `SELECT step_number, step_name, process_type, inspection_criteria
             FROM qc_polishing_sequences
             WHERE tenant_id = $1 AND (product_id = $2 OR product_id IS NULL)
             ORDER BY step_number ASC`,
            [session.user.tenantId, itemData.product_id]
          );

          for (const step of seqRes.rows) {
            itemsToInsert.push({
              id: `polish-step-${step.step_number}`,
              name: `Polishing Step ${step.step_number}: ${step.step_name} (${step.inspection_criteria})`,
              type: "checklist",
            });
          }
        }

        // 8. Generate inspection checklist line items for Piece 1 through Piece N
        if (!requirements.checklist && stage === "final") {
          itemsToInsert.push(
            { id: "chk-stability", name: "Structural Stability & Weight-bearing Test", type: "checklist" },
            { id: "chk-cleanliness", name: "Cleanliness & Protective Wiping", type: "checklist" },
            { id: "chk-packaging", name: "Packaging Quality & Corner Foam Protection", type: "checklist" },
            { id: "chk-labeling", name: "Carton Barcode Labeling & Product Identification", type: "checklist" },
            { id: "chk-customer", name: "Customer-Specific Quality Requirements", type: "checklist" }
          );
        }
        for (const item of itemsToInsert) {
            await client.query(
              `INSERT INTO qc_inspection_items (
                 tenant_id, inspection_id, piece_number, item_name, item_type,
                 result, nominal_value, tolerance_mm, unit
               ) SELECT $1, $2, piece, $3, $4, 'pass', $5, $6, $7
                 FROM generate_series(1, $8::int) AS piece`,
              [
                session.user.tenantId,
                createdInsp.id,
                item.name,
                item.type,
                item.nominalMm ?? null,
                item.toleranceMm ?? null,
                item.unit || "mm",
                effectiveQty,
              ]
            );
        }

        return createdInsp;
      }
    );

    // 9. Append-Only Audit Logging
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "INSPECTION_CREATED",
      entityType: "qc_inspection",
      entityId: inspection.id,
      changes: {
        inspectionNumber: inspection.inspection_number,
        stage: inspection.stage,
        inspectedQuantity: inspection.inspected_quantity,
        orderId,
        orderItemId,
      },
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
    });

    return NextResponse.json({ success: true, inspection }, { status: 201 });
  } catch (error: any) {
    if (error instanceof InspectionInputError) return NextResponse.json({error:error.message},{status:400});
    console.error("POST /api/qc/inspections error:", error);
    return NextResponse.json({ error: error.message || "Failed to create inspection" }, { status: 500 });
  }
}
