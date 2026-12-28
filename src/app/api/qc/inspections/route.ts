import { tell } from "@/lib/notify";
import { activeInspector } from "@/lib/qc/inspectors";
import { scopeReady } from "@/lib/scope/ready";
import { LIST_LIMIT, newest, readPage } from "@/lib/paging";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";
import { loadQualityRequirements } from "@/lib/qc/requirements";
import { FIRST_PIECES, isInlineRepeat, midlineSample, piecesMade } from "@/lib/qc/line-process";
import { acceptancePlan, describeLimits, LEVELS, type AcceptancePlan } from "@/lib/qc/acceptance";
import { acceptanceReady, acceptanceState } from "@/lib/qc/acceptance-db";
import { suggestedChecks } from "@/lib/qc/checklist";
import { loggedPieces } from "@/lib/operations/production";
import { packingAhead } from "@/lib/qc/route-progress";
import { orderStopped } from "@/lib/orders/status";
import { loadLineProcess, unclearedQuantity } from "@/lib/qc/line-process-db";

const createInspectionSchema = z.object({
  /** A manager may give the inspection to somebody else. Left out, whoever starts it does it. */
  inspectorId: z.string().uuid().optional(),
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
  notes: z.string().max(4000).optional(),
  /** Final QC only: check a sample and accept or hold the whole lot. */
  acceptance: z.object({ level: z.enum(["normal", "strict"]), lotFinished: z.literal(true), correction: z.string().trim().max(1000).optional() }).strict().optional(),
  /** Why a cleared inline is being repeated, for example a machine or tool change. */
  repeatReason: z.string().trim().max(1000).optional(),
});
class InspectionInputError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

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

  const page = newest(await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let where = "qi.tenant_id = $1";
      const params: unknown[] = [session.user.tenantId];
      if (!canReadAll) {
        params.push(session.user.userId);
        where += ` AND ${assignedInspectionScope(session.user.roleId, params.length)}`;
      }

      if (stage && stage !== "ALL") {
        params.push(stage.split(","));
        where += ` AND qi.stage = ANY($${params.length}::text[])`;
      } else if (!stage) {
        params.push("inline");
        where += ` AND qi.stage = $${params.length}`;
      }

      if (status) {
        params.push(status);
        where += ` AND qi.status = $${params.length}`;
      }

      const { q, like } = readPage(searchParams);
      // Without a search the newest rows are picked first, so names and defects are looked up for those rows only.
      const picked = `(SELECT * FROM qc_inspections qi WHERE ${where} ORDER BY qi.created_at DESC LIMIT ${LIST_LIMIT + 1}) qi`;
      if (q) params.push(like);
      const query = `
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
               (SELECT count(*)::int FROM qc_defects qd WHERE qd.inspection_id = qi.id AND qd.tenant_id = qi.tenant_id) AS defect_count
        FROM ${q ? "qc_inspections qi" : picked}
        JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
        JOIN production_order_items poi ON poi.id = qi.order_item_id AND poi.tenant_id = qi.tenant_id
        JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
        LEFT JOIN product_drawings pd ON pd.id = qi.drawing_id AND pd.tenant_id = qi.tenant_id
        LEFT JOIN users u ON u.id = qi.inspector_id
        LEFT JOIN users approver ON approver.id = qi.approved_by
        LEFT JOIN factory_floors ff ON ff.id = qi.floor_id AND ff.tenant_id = qi.tenant_id
        LEFT JOIN qc_sampling_rules sr ON sr.id = qi.sampling_rule_id AND sr.tenant_id = qi.tenant_id
        ${q ? `WHERE ${where} AND concat_ws(' ', qi.inspection_number, po.order_number, p.sku, p.name, u.full_name, poi.batch_number) ILIKE $${params.length} ESCAPE '\\'` : ""}
        ORDER BY qi.created_at DESC LIMIT ${LIST_LIMIT + 1}`;

      const res = await client.query(query, params);
      return res.rows;
    }
  ));

  return NextResponse.json({ success: true, inspections: page.rows, hasMore: page.hasMore });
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
    floorId: chosenFloor,
    departmentId,
    samplingRuleType: inputRuleType,
    samplingRuleId,
    samplingReason,
    inspectedQuantity: inputQty,
    productionProgressPct,
    polishingSequenceId,
    notes,
    repeatReason, acceptance, inspectorId,
  } = parsed.data;
  const forSomebodyElse = !!inspectorId && inspectorId !== session.user.userId;
  if (forSomebodyElse && !session.user.isSuperAdmin && !hasPermission(session.user.roleId, "qc:create"))
    return NextResponse.json({ error: "Only a QA manager can assign an inspection to somebody else." }, { status: 403 });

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
                  p.sku, p.name AS product_name, p.tolerance_mm, p.category_id, cat.name AS category_name,
                  (SELECT 'polishing' = ANY(mp.steps) FROM manufacturing_plans mp WHERE mp.tenant_id = poi.tenant_id AND mp.order_item_id = poi.id) AS polished,
                  p.length_mm, p.width_mm, p.height_mm
           FROM production_order_items poi
           JOIN production_orders po ON po.id = poi.order_id AND po.tenant_id = poi.tenant_id
           JOIN products p ON p.id = poi.product_id AND p.tenant_id = poi.tenant_id
           LEFT JOIN product_categories cat ON cat.id = p.category_id AND cat.tenant_id = p.tenant_id
           WHERE poi.id = $1 AND poi.order_id = $2 AND poi.tenant_id = $3
           FOR UPDATE OF poi`,
          [orderItemId, orderId, session.user.tenantId]
        );

        if (itemRes.rows.length === 0) {
          throw new InspectionInputError("Specified order item does not belong to this company.", 404);
        }
        const itemData = itemRes.rows[0];
        if (forSomebodyElse && !(await activeInspector(client, session.user.tenantId!, inspectorId!)))
          throw new InspectionInputError("Choose an active inspector or QA manager in this company.", 400);

        const stopped = orderStopped({ order_number: itemData.order_number, status: itemData.order_status });
        if (stopped) throw new InspectionInputError(stopped, 409);
        // The row lock above keeps two people from starting the same check at once.
        const line = ["inline", "midline", "final"].includes(stage)
          ? await loadLineProcess(client, session.user.tenantId!, orderItemId) : null;
        const blocked = line?.blocked[stage as "inline" | "midline" | "final"];
        if (blocked) throw new InspectionInputError(blocked, 409);
        const repeating = stage === "inline" && !!line && isInlineRepeat(line);
        if (repeating && !repeatReason) {
          throw new InspectionInputError(`Inline ${line!.inline.inspectionNumber} already cleared this line. Give a reason to repeat it, such as a machine or tool change.`, 409);
        }
        // The daily production log is the truth when it exists; otherwise the inspector says how far production is.
        const logged = stage === "midline" || stage === "final" ? await loggedPieces(client, session.user.tenantId!, orderItemId) : null;
        const ordered = Number(itemData.ordered_quantity), progress = logged === null ? productionProgressPct : Math.min(100, Math.floor((logged * 100) / ordered) || (logged ? 1 : 0));
        const made = logged === null ? piecesMade(ordered, progress ?? 0) : Math.min(ordered, logged);
        if (stage === "final" && logged !== null && acceptance && logged < ordered) throw new InspectionInputError(`Only ${logged} of ${ordered} pieces are in the production log. The whole lot must be made before it can be sampled.`, 409);
        if (stage === "midline") {
          if (!progress) throw new InspectionInputError("Enter how much of the order has been produced so far.");
          const before = line!.midline.progressPct;
          if (logged === null && before !== null && progress < before)
            throw new InspectionInputError(`Production was already at ${before}% at midline ${line!.midline.inspectionNumber}.`);
        }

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
        let plan: AcceptancePlan | null = null;
        if (acceptance) {
          if (stage !== "final") throw new InspectionInputError("Only Final QC can accept a lot on a sample.");
          if (!(await acceptanceReady(client))) throw new InspectionInputError("Accepting lots on a sample is not switched on yet.", 409);
          // Lock the line, so two people cannot sample the same lot at once.
          await client.query("SELECT 1 FROM production_order_items WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [session.user.tenantId, orderItemId]);
          const lot = await acceptanceState(client, session.user.tenantId!, orderItemId);
          if (lot.reason) throw new InspectionInputError(lot.reason, 409);
          if (!lot.levels.includes(acceptance.level)) throw new InspectionInputError("The last sample of this lot failed, so the next one must use the strict limits.", 409);
          if (lot.failures && (acceptance.correction?.length || 0) < 5) throw new InspectionInputError("Say what was sorted or corrected since the last sample failed.");
          plan = { ...acceptancePlan(lot.lotSize, acceptance.level)!, ...(acceptance.correction ? { correction: acceptance.correction } : {}) };
        }
        let ruleType = inputRuleType || "fixed_quantity";
        if (plan) {
          effectiveQty = plan.sample;
          ruleType = "batch";
        } else if (stage === "inline") {
          effectiveQty = Math.min(FIRST_PIECES, Number(itemData.ordered_quantity));
          ruleType = "fixed_quantity";
        } else if (samplingRuleId) {
          const rules = await client.query(
            "SELECT * FROM qc_sampling_rules WHERE id=$1 AND tenant_id=$2 AND stage=$3",
            [samplingRuleId, session.user.tenantId, stage]
          );
          if (!rules.rowCount) throw new InspectionInputError("Select a sampling rule for this stage.");
          const rule = rules.rows[0];
          ruleType = rule.rule_type;
          if (stage === "midline" && ruleType !== "manual") effectiveQty = midlineSample(rule, made, 0);
          else if (ruleType === "fixed_quantity") effectiveQty = Number(rule.fixed_quantity);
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
          throw new InspectionInputError(effectiveQty > 10000
            ? `This would check ${effectiveQty.toLocaleString("en-IN")} pieces at once, and one inspection covers up to 10,000. Choose a smaller sample.`
            : "Sample quantity must be between 1 and the ordered quantity.");
        }
        if (stage === "midline" && effectiveQty > made) {
          throw new InspectionInputError(`Only about ${made} pieces have been made so far. Lower the sample or update the production progress.`);
        }
        if (stage === "final") {
          const left = await unclearedQuantity(client, session.user.tenantId!, orderItemId);
          if (effectiveQty > left) throw new InspectionInputError(left > 0
            ? `Only ${left} pieces are left to check. The rest are cleared, in repair or already in a Final QC.`
            : "Every piece on this line is cleared, in repair or already in a Final QC.", 409);
        }
        // Supervisors see work by floor, so an inspection without one would be hidden from them. Use what is already known.
        const floorId = chosenFloor || (await client.query(`SELECT f.id FROM factory_floors f WHERE f.tenant_id=$1 AND f.status='active' AND f.id=CASE WHEN $4::uuid IS NOT NULL THEN (SELECT d.floor_id FROM factory_departments d WHERE d.tenant_id=$1 AND d.id=$4) ELSE coalesce(
            (SELECT i.floor_id FROM qc_inspections i WHERE i.tenant_id=$1 AND i.order_item_id=$2 AND i.floor_id IS NOT NULL ORDER BY i.created_at DESC LIMIT 1),
            (SELECT min(a.floor_id::text)::uuid FROM user_floor_assignments a WHERE a.tenant_id=$1 AND a.user_id=$3 HAVING count(*)=1),
            (SELECT min(x.id::text)::uuid FROM factory_floors x WHERE x.tenant_id=$1 AND x.status='active' HAVING count(*)=1)) END`,
          [session.user.tenantId, orderItemId, inspectorId || session.user.userId, departmentId || null])).rows[0]?.id;
        if (floorId && !(await client.query("SELECT 1 FROM factory_floors WHERE id=$1 AND tenant_id=$2 AND status='active'", [floorId,session.user.tenantId])).rowCount) {
          throw new InspectionInputError("Choose an active floor in this company.");
        }
        if (departmentId && !(await client.query("SELECT 1 FROM factory_departments WHERE id=$1 AND tenant_id=$2 AND ($3::uuid IS NULL OR floor_id=$3)", [departmentId,session.user.tenantId,floorId||null])).rowCount) {
          throw new InspectionInputError("Choose a department in this company and floor.");
        }
        if (polishingSequenceId && !(await client.query(
          "SELECT 1 FROM qc_polishing_sequences WHERE id=$1 AND tenant_id=$2 AND (product_id=$3 OR product_id IS NULL)",
          [polishingSequenceId, session.user.tenantId, itemData.product_id]
        )).rowCount) {
          throw new InspectionInputError("Choose a valid polishing sequence for this product.");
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
             $7, $8, $9, $10, '${forSomebodyElse ? "assigned" : "in_progress"}',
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
            inspectorId || session.user.userId,
            floorId || null,
            departmentId || null,
            inspectionNumber,
            effectiveQty,
            ruleType,
            samplingRuleId || null,
            plan ? `Sample for a lot of ${plan.lotSize} (${LEVELS[plan.level].label.toLowerCase()} limits: ${describeLimits(plan.limits)}).${plan.correction ? ` Since the last sample: ${plan.correction}` : ""}` : samplingReason || null,
            (stage === "midline" ? progress : productionProgressPct) ?? null,
            polishingSequenceId || null,
            [repeating ? `Repeat inline: ${repeatReason}` : "", notes || `${stageLabel} for ${itemData.sku} (${itemData.order_number})`].filter(Boolean).join("\n"),
          ]
        );
        const createdInsp = inspRes.rows[0];
        const requirements = await loadQualityRequirements(client, session.user.tenantId!, itemData.product_id, stage);
        await client.query(
          "UPDATE qc_inspections SET quality_requirements=$1::jsonb WHERE tenant_id=$2 AND id=$3",
          [JSON.stringify(plan ? { ...requirements, acceptance: plan } : requirements), session.user.tenantId, createdInsp.id],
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
          // No approved checklist yet: use checks that suit this kind of product.
          ...suggestedChecks(`${itemData.product_name} ${itemData.category_name || ""}`, stage).map((name, n) => ({ id: `suggested-${n}`, name, type: "checklist" })),
        ];

        // 7. If Polishing Sequence configured, append configurable polishing checkpoints (PRD 7.4)
        const itemsToInsert: TemplateChecklistItem[] = requirements.checklist
          ? requirements.checklist.items.map((item: {name:string;type:string;unit?:string;nominal?:number;tolerance?:number}, index:number) => ({
              id: "configured-"+index, name:item.name, type:item.type, unit:item.unit,
              nominalMm:item.nominal, toleranceMm:item.tolerance,
            }))
          : baseline;
        // Polishing steps belong only on lines that are polished here.
        if (!requirements.checklist && (polishingSequenceId || (stage === "midline" && itemData.polished !== false))) {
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

        // A midline sample must prove that what went wrong on the first pieces has stayed fixed.
        if (stage === "midline") for (const finding of line!.findings) {
          itemsToInsert.push({ id: `inline-${finding.defect_code}`, type: "checklist",
            name: `Inline finding fixed: ${finding.defect_code} - ${finding.description}`.slice(0, 250) });
        }
        // Production goes back on hold while a cleared inline is repeated.
        if (stage === "inline") await client.query(
          "UPDATE production_order_items SET status='pending_inline_qc' WHERE tenant_id=$1 AND id=$2 AND status='in_production'",
          [session.user.tenantId, orderItemId]);

        // 8. Generate inspection checklist line items for Piece 1 through Piece N
        if (!requirements.checklist && stage === "final") {
          itemsToInsert.push(
            // Lines with their own packing step are packed after Final QC, so packing is checked there.
            ...(await packingAhead(client, session.user.tenantId!, orderItemId) ? [] : [
              { id: "chk-packaging", name: "Packaging Quality & Corner Foam Protection", type: "checklist" },
              { id: "chk-labeling", name: "Carton Barcode Labeling & Product Identification", type: "checklist" },
            ]),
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
                // In a lot sample every piece is looked at, and a few of them are measured.
                plan && item.type === "measurement" ? plan.measure : effectiveQty,
              ]
            );
        }

        if (forSomebodyElse) await tell(client, session.user.tenantId!, session.user.userId, { users: [inspectorId] },
          `${createdInsp.inspection_number} is assigned to you: ${itemData.product_name}, ${itemData.order_number}.`, { type: "inspection", id: createdInsp.id }, "assigned");
        else if (await scopeReady(client)) await client.query("UPDATE qc_inspections SET started_at=now() WHERE tenant_id=$1 AND id=$2", [session.user.tenantId, createdInsp.id]);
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
        ...(forSomebodyElse ? { assignedTo: inspectorId } : {}),
        orderId,
        orderItemId,
      },
      ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1",
    });

    return NextResponse.json({ success: true, inspection }, { status: 201 });
  } catch (error: any) {
    if (error instanceof InspectionInputError) return NextResponse.json({error:error.message},{status:error.status});
    console.error("POST /api/qc/inspections error:", error);
    return NextResponse.json({ error: "Failed to create inspection" }, { status: 500 });
  }
}
