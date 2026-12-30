import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { createManufacturingPlan, hardwareChecks, hardwareKinds, nextStep, routeSteps, routingSchema, stageTopics } from "@/lib/manufacturing";
import { recordAuditEvent } from "@/lib/audit";
import { deriveOrderStatus, orderStopped } from "@/lib/orders/status";
import { refuseBlockedSupplier } from "@/lib/iso/suppliers";
import { NOT_READY, operationsReady } from "@/lib/operations/ready";
import { advanceRoute } from "@/lib/qc/route-progress";
import { loadLineProcess, loadLineProcesses } from "@/lib/qc/line-process-db";

const resolution = {
  rootCause: z.string().trim().max(4000).optional(),
  correction: z.string().trim().max(4000).optional(),
  verification: z.string().trim().max(4000).optional(),
};
const text = z.string().trim().min(1).max(4000);
const id = z.string().uuid();
const nonconformance=z.object({
  disposition:z.enum(["red_bin","quarantine","rework","reject"]),
  quantity:z.number().int().positive(), location:text
});
const inputSchema = z.union([
  z.object({action:z.literal("supplier"),name:z.string().trim().min(2).max(180),contact:z.string().trim().max(250).optional()}),
  z.object({action:z.literal("supplier_edit"),supplierId:id,name:z.string().trim().min(2).max(180),contact:z.string().trim().max(250).nullable().optional()}),
  z.object({action:z.literal("replan"),planId:id,routing:routingSchema}),
  z.object({action:z.literal("hardware_remove"),planId:id,hardwareId:id}),
  z.object({ action:z.literal("template"), productId:id, stage:z.string(), reference:text,
    topics:z.array(z.string().trim().min(1).max(300)).min(1).max(50) }),
  z.object({ action: z.literal("plan"), orderItemId: id, routing: routingSchema }),
  z.object({ action: z.literal("assign"), planId: id, userId: id }),
  z.object({ action: z.literal("claim"), planId: id }),
  z.object({ action: z.literal("hardware"), planId: id, hardwareId: id.optional(), kind: z.enum(hardwareKinds),
    itemName: text, supplierId:id, batch: text, quantity: z.number().int().positive(),
    specification: text, expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
  z.object({ action: z.literal("hardware_check"), planId: id, hardwareId: id,
    outcome: z.enum(["pass","fail"]), checks: z.array(z.boolean()), notes: text, nonconformance:nonconformance.optional(), ...resolution }),
  z.object({ action: z.literal("step"), planId: id, stepIndex: z.number().int().nonnegative(),
    outcome: z.enum(["pass","fail","na"]), notes: text, reference:text,
    checkResults:z.array(z.enum(["pass","fail","na"])).default([]), templateId:id.optional(),
    inspectionId: id.optional(), nonconformance:nonconformance.optional(), ...resolution }),
]);
class RuleError extends Error { constructor(message: string, public status = 400) { super(message); } }
const escapeLike=(v:string)=>v.replace(/[\\%_]/g,"\\$&");
const resolved = (v: { rootCause?: string; correction?: string; verification?: string }) =>
  !!(v.rootCause && v.correction && v.verification);

export async function GET(req: NextRequest) {
  const s = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!s?.user.tenantId) return NextResponse.json({error:"Unauthorized"}, {status:401});
  const can = (p:string) => hasPermission(s.user.roleId,p);
  if (!can("orders:read") && !can("qc:read_all")) return NextResponse.json({error:"Forbidden"}, {status:403});
  if (req.nextUrl.searchParams.get("catalog")==="suppliers")
    return withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId,isSuperAdmin:s.user.isSuperAdmin},async c=>
      NextResponse.json({suppliers:(await c.query("SELECT id,name,contact FROM manufacturing_suppliers WHERE tenant_id=$1 ORDER BY name",
        [s.user.tenantId])).rows}));
  const all = can("qc:read_all") || can("orders:manage") || can("reports:read_all");
  const product = req.nextUrl.searchParams.get("productId");
  const q=(req.nextUrl.searchParams.get("q")||"").trim().slice(0,120);
  const qLike=`%${escapeLike(q)}%`;
  const offset=Number(req.nextUrl.searchParams.get("offset")||0);
  if (!Number.isSafeInteger(offset) || offset<0 || offset>1000000)
    return NextResponse.json({error:"Invalid offset"}, {status:400});
  if (product && !id.safeParse(product).success) return NextResponse.json({error:"Invalid product"}, {status:400});
  return withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId,isSuperAdmin:s.user.isSuperAdmin}, async c => {
    const plans = (await c.query(
      `SELECT mp.*, po.order_number, p.name product_name, p.sku, u.full_name assigned_name,
        coalesce((SELECT array_agg(st.stage) FROM production_stage_tasks st WHERE st.tenant_id=mp.tenant_id
          AND st.order_item_id=mp.order_item_id AND st.assigned_to=$3),'{}'::text[]) assigned_stages
       FROM manufacturing_plans mp JOIN production_order_items oi ON oi.id=mp.order_item_id AND oi.tenant_id=mp.tenant_id
       JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=mp.tenant_id
       JOIN products p ON p.id=mp.product_id AND p.tenant_id=mp.tenant_id
       LEFT JOIN users u ON u.id=mp.assigned_to
       WHERE mp.tenant_id=$1 AND ($2::boolean OR mp.assigned_to=$3 OR ($6::boolean AND mp.assigned_to IS NULL)
         OR EXISTS(SELECT 1 FROM production_stage_tasks st WHERE st.tenant_id=mp.tenant_id
           AND st.order_item_id=mp.order_item_id AND st.assigned_to=$3)) AND ($4::uuid IS NULL OR mp.product_id=$4)
       AND ($5='' OR concat_ws(' ',po.order_number,p.sku,p.name,mp.supplier_name) ILIKE $8 ESCAPE '\\')
       ORDER BY mp.created_at DESC,mp.id DESC LIMIT 201 OFFSET $7`, [s.user.tenantId,all,s.user.userId,product,q,can("qc:create_assigned"),offset,qLike])).rows;
    const hasMore=plans.length>200;
    if (hasMore) plans.pop();
    const unrouted=all ? (await c.query(`SELECT oi.id,oi.product_id,po.order_number,p.sku,p.name product_name
      FROM production_order_items oi
      JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=oi.tenant_id
      JOIN products p ON p.id=oi.product_id AND p.tenant_id=oi.tenant_id
      WHERE oi.tenant_id=$1 AND ($2::uuid IS NULL OR oi.product_id=$2)
      AND NOT EXISTS (SELECT 1 FROM manufacturing_plans mp WHERE mp.tenant_id=oi.tenant_id AND mp.order_item_id=oi.id)
      AND ($3='' OR concat_ws(' ',po.order_number,p.sku,p.name) ILIKE $4 ESCAPE '\\')
      ORDER BY po.created_at DESC,oi.created_at DESC,oi.id DESC LIMIT 201`,[s.user.tenantId,product,q,qLike])).rows : [];
    const hasMoreUnrouted=unrouted.length>200;
    if(hasMoreUnrouted)unrouted.pop();
    const ids = plans.map(p=>p.id);
    const gates = await loadLineProcesses(c, s.user.tenantId!, plans.map(p=>p.order_item_id));
    for (const plan of plans) plan.process = gates.get(plan.order_item_id);
    const events = (await c.query("SELECT * FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=ANY($2::uuid[]) ORDER BY recorded_at,id", [s.user.tenantId,ids])).rows;
    const hardware = (await c.query("SELECT * FROM manufacturing_hardware WHERE tenant_id=$1 AND plan_id=ANY($2::uuid[]) ORDER BY created_at,id", [s.user.tenantId,ids])).rows;
    const checks = (await c.query("SELECT * FROM manufacturing_hardware_checks WHERE tenant_id=$1 AND hardware_id=ANY($2::uuid[]) ORDER BY recorded_at,id", [s.user.tenantId,hardware.map(h=>h.id)])).rows;
    const templates=(await c.query(`SELECT DISTINCT ON (product_id,stage) * FROM manufacturing_templates
      WHERE tenant_id=$1 AND (product_id=ANY($2::uuid[]) OR product_id=$3::uuid)
      ORDER BY product_id,stage,version DESC`,[s.user.tenantId,plans.map(p=>p.product_id),product])).rows;
    const finals = (await c.query(
      `SELECT id,order_item_id,inspection_number FROM qc_inspections WHERE tenant_id=$1
       AND stage='final' AND status='approved' AND order_item_id IN
       (SELECT order_item_id FROM manufacturing_plans WHERE tenant_id=$1 AND id=ANY($2::uuid[]))`,[s.user.tenantId,ids])).rows;
    const users = can("qc:approve") ? (await c.query(
      `SELECT u.id,u.full_name FROM tenant_memberships m JOIN users u ON u.id=m.user_id
       WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active'
       AND m.role_id IN ('QA_INSPECTOR','QA_MANAGER') ORDER BY u.full_name`,[s.user.tenantId])).rows : [];
    return NextResponse.json({plans,unrouted,hasMoreUnrouted,events,hardware,checks,finals,users,templates,hasMore,
      permissions:{manage:can("orders:manage"),approve:can("qc:approve"),record:can("qc:create")||can("qc:create_assigned"),
        manageRoutes:can("orders:manage")||can("qc:manage_templates"),
        claim:can("qc:create_assigned"),
        recordAll:can("qc:create"),manageTemplates:can("qc:manage_templates"),
        manageSuppliers:can("orders:manage")||can("qc:manage_templates"),userId:s.user.userId},
      next: Object.fromEntries(plans.map(p=>[p.id,nextStep(events.filter(e=>e.plan_id===p.id),p.steps)]))});
  });
}

export async function POST(req: NextRequest) {
  const s = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!s?.user.tenantId) return NextResponse.json({error:"Unauthorized"}, {status:401});
  const can = (p:string) => hasPermission(s.user.roleId,p);
  let body: unknown;
  try { body=await req.json(); } catch { return NextResponse.json({error:"Invalid JSON"}, {status:400}); }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({error:"Check the required fields.", details:parsed.error.flatten()}, {status:400});
  const v=parsed.data, tenant=s.user.tenantId, user=s.user.userId;
  try {
    const result=await withTenantContext({tenantId:tenant,userId:user,isSuperAdmin:s.user.isSuperAdmin}, async c => {
      if ((["supplier_edit","replan","hardware_remove"].includes(v.action) || (v.action==="hardware" && v.hardwareId)) && !(await operationsReady(c))) throw new RuleError(NOT_READY,409);
      if (v.action==="supplier") {
        if (!can("orders:manage") && !can("qc:manage_templates")) throw new RuleError("Supplier management permission required.",403);
        const r=await c.query(`INSERT INTO manufacturing_suppliers(tenant_id,name,contact,created_by)
          VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,name) DO NOTHING RETURNING id`,[tenant,v.name,v.contact||null,user]);
        if (!r.rowCount) throw new RuleError("This supplier already exists.",409);
        return r.rows[0];
      }
      if (v.action==="supplier_edit") {
        if (!can("orders:manage") && !can("qc:manage_templates")) throw new RuleError("Supplier management permission required.",403);
        if ((await c.query("SELECT 1 FROM manufacturing_suppliers WHERE tenant_id=$1 AND lower(name)=lower($2) AND id<>$3",[tenant,v.name,v.supplierId])).rowCount) throw new RuleError("Another supplier already has this name.",409);
        const r=await c.query("UPDATE manufacturing_suppliers SET name=$3,contact=$4 WHERE tenant_id=$1 AND id=$2 RETURNING id",[tenant,v.supplierId,v.name,v.contact||null]);
        if (!r.rowCount) throw new RuleError("Supplier not found.",404);
        return r.rows[0];
      }
      if (v.action==="template") {
        if (!can("qc:manage_templates")) throw new RuleError("Template management permission required.",403);
        if (!Object.hasOwn(stageTopics,v.stage)) throw new RuleError("Select a supported checkpoint.");
        if (!(await c.query("SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2",[tenant,v.productId])).rowCount)
          throw new RuleError("Product not found.",404);
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[tenant+":"+v.productId+":"+v.stage]);
        return (await c.query(`INSERT INTO manufacturing_templates(tenant_id,product_id,stage,version,reference,topics,created_by)
          SELECT $1,$2,$3,COALESCE(MAX(version),0)+1,$4,$5,$6 FROM manufacturing_templates
          WHERE tenant_id=$1 AND product_id=$2 AND stage=$3 RETURNING id`,
          [tenant,v.productId,v.stage,v.reference,v.topics,user])).rows[0];
      }
      if (v.action==="plan") {
        if (!can("orders:manage") && !can("qc:manage_templates")) throw new RuleError("Route management permission required.",403);
        const item=(await c.query(
          `SELECT id,product_id FROM production_order_items WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,[tenant,v.orderItemId])).rows[0];
        if (!item) throw new RuleError("Order line not found.",404);
        if ((await c.query("SELECT 1 FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=$2",[tenant,item.id])).rowCount)
          throw new RuleError("This order line already has a plan.",409);
        return {id:await createManufacturingPlan(c,tenant,user,item.id,item.product_id,v.routing)};
      }
      const plan=(await c.query("SELECT * FROM manufacturing_plans WHERE tenant_id=$1 AND id=$2 FOR UPDATE",[tenant,v.planId])).rows[0];
      if (!plan) throw new RuleError("Plan not found.",404);
      const order=(await c.query(`SELECT po.order_number,po.status FROM production_order_items oi JOIN production_orders po ON po.id=oi.order_id AND po.tenant_id=oi.tenant_id
        WHERE oi.tenant_id=$1 AND oi.id=$2`,[tenant,plan.order_item_id])).rows[0];
      const stopped=orderStopped(order);
      if (stopped) throw new RuleError(stopped,409);
      if (v.action==="replan") {
        if (!can("orders:manage") && !can("qc:manage_templates")) throw new RuleError("Route management permission required.",403);
        const started=(await c.query(`SELECT (SELECT count(*) FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2)+(SELECT count(*) FROM manufacturing_hardware WHERE tenant_id=$1 AND plan_id=$2)
          +(SELECT count(*) FROM qc_inspections WHERE tenant_id=$1 AND order_item_id=$3 AND status<>'cancelled') n`,[tenant,plan.id,plan.order_item_id])).rows[0].n;
        if (Number(started)) throw new RuleError("Work has already started on this route, so it cannot be changed.",409);
        const barred=v.routing.sourcing==="outsource"?await refuseBlockedSupplier(c,tenant,v.routing.supplierId):null; if (barred) throw new RuleError(barred,409);
        let supplier:string|null=null;
        if (v.routing.sourcing==="outsource") { supplier=(await c.query("SELECT name FROM manufacturing_suppliers WHERE tenant_id=$1 AND id=$2",[tenant,v.routing.supplierId])).rows[0]?.name; if (!supplier) throw new RuleError("Select a supplier belonging to this company."); }
        await c.query("UPDATE manufacturing_plans SET sourcing=$3,entry_stage=$4,supplier_name=$5,supplier_id=$6,steps=$7 WHERE tenant_id=$1 AND id=$2",
          [tenant,plan.id,v.routing.sourcing,v.routing.entryStage,supplier,supplier?v.routing.supplierId:null,routeSteps(v.routing)]);
        // Our own first pieces are checked only on lines we make ourselves.
        await c.query("UPDATE production_order_items SET status=$3 WHERE tenant_id=$1 AND id=$2",[tenant,plan.order_item_id,v.routing.sourcing==="in_house"?"pending_inline_qc":"in_production"]);
        await c.query("UPDATE production_orders SET status=$3 WHERE tenant_id=$1 AND id=(SELECT order_id FROM production_order_items WHERE tenant_id=$1 AND id=$2)",[tenant,plan.order_item_id,await deriveOrderStatus(c,tenant,(await c.query("SELECT order_id FROM production_order_items WHERE tenant_id=$1 AND id=$2",[tenant,plan.order_item_id])).rows[0].order_id)]);
        return {id:plan.id};
      }
      if (v.action==="claim") {
        if (!can("qc:create_assigned") && !can("qc:create")) throw new RuleError("Inspector permission required.",403);
        if (plan.assigned_to) throw new RuleError("This route is already assigned. Refresh the list.",409);
        await c.query("UPDATE manufacturing_plans SET assigned_to=$1 WHERE tenant_id=$2 AND id=$3",[user,tenant,plan.id]);
        return {id:plan.id};
      }
      if (v.action==="assign") {
        if (!can("qc:approve")) throw new RuleError("QA approval permission required.",403);
        const member=await c.query(`SELECT 1 FROM tenant_memberships m JOIN users u ON u.id=m.user_id
          WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.status='active' AND u.status='active'
          AND m.role_id IN ('QA_INSPECTOR','QA_MANAGER')`,[tenant,v.userId]);
        if (!member.rowCount) throw new RuleError("Select an active QA member.");
        await c.query("UPDATE manufacturing_plans SET assigned_to=$1 WHERE tenant_id=$2 AND id=$3",[v.userId,tenant,plan.id]);
        return {id:plan.id};
      }
      const stageAssignee=v.action==="step" && can("qc:create_assigned") && (await c.query(
        `SELECT 1 FROM production_stage_tasks WHERE tenant_id=$1 AND order_item_id=$2
          AND stage=$3 AND assigned_to=$4`,[tenant,plan.order_item_id,plan.steps[v.stepIndex],user])).rowCount!>0;
      if (!can("qc:create") && !(can("qc:create_assigned") && plan.assigned_to===user) && !stageAssignee &&
          !((v.action==="hardware"||v.action==="hardware_remove") && can("orders:manage")))
        throw new RuleError("This plan is not assigned to you.",403);
      if ((v.action==="step"||v.action==="hardware_check") && v.outcome==="fail" && !v.nonconformance)
        throw new RuleError("Record the affected quantity and containment location for a failed check.");
      if (v.action==="step" && v.nonconformance) {
        const line=(await c.query("SELECT ordered_quantity FROM production_order_items WHERE tenant_id=$1 AND id=$2",
          [tenant,plan.order_item_id])).rows[0];
        if (!line || v.nonconformance.quantity>line.ordered_quantity)
          throw new RuleError("Affected quantity cannot exceed the order line quantity.");
      }
      const events=(await c.query("SELECT * FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2 ORDER BY recorded_at,id",[tenant,plan.id])).rows;
      const next=nextStep(events,plan.steps);
      const hardware=(await c.query("SELECT * FROM manufacturing_hardware WHERE tenant_id=$1 AND plan_id=$2 ORDER BY created_at,id",[tenant,plan.id])).rows;
      const hardwareIds=hardware.map(h=>h.id);
      const checks=(await c.query("SELECT * FROM manufacturing_hardware_checks WHERE tenant_id=$1 AND hardware_id=ANY($2::uuid[]) ORDER BY recorded_at,id",[tenant,hardwareIds])).rows;
      if (v.action==="hardware_remove" || (v.action==="hardware" && v.hardwareId)) {
        if (!hardware.some(h=>h.id===v.hardwareId)) throw new RuleError("Hardware lot not found.",404);
        if (checks.some(x=>x.hardware_id===v.hardwareId)) throw new RuleError("This lot was already checked, so its record cannot change.",409);
      }
      if (v.action==="hardware_remove") return (await c.query("DELETE FROM manufacturing_hardware WHERE tenant_id=$1 AND id=$2 RETURNING id",[tenant,v.hardwareId])).rows[0];
      if (v.action==="hardware") {
        if (next > plan.steps.indexOf("hardware")) throw new RuleError("Hardware QC is already closed.",409);
        const supplier=(await c.query("SELECT name FROM manufacturing_suppliers WHERE tenant_id=$1 AND id=$2",[tenant,v.supplierId])).rows[0];
        if (!supplier) throw new RuleError("Select a supplier belonging to this company.");
        const barred=await refuseBlockedSupplier(c,tenant,v.supplierId); if (barred) throw new RuleError(barred,409);
        if (v.hardwareId) return (await c.query(`UPDATE manufacturing_hardware SET kind=$3,item_name=$4,supplier_name=$5,batch=$6,quantity=$7,specification=$8,expiry_date=$9,supplier_id=$10
          WHERE tenant_id=$1 AND id=$2 RETURNING id`,[tenant,v.hardwareId,v.kind,v.itemName,supplier.name,v.batch,v.quantity,v.specification,v.expiryDate||null,v.supplierId])).rows[0];
        const row=(await c.query(`INSERT INTO manufacturing_hardware
          (tenant_id,plan_id,kind,item_name,supplier_name,batch,quantity,specification,expiry_date,created_by,supplier_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [tenant,plan.id,v.kind,v.itemName,supplier.name,v.batch,v.quantity,v.specification,v.expiryDate||null,user,v.supplierId])).rows[0];
        return row;
      }
      if (v.action==="hardware_check") {
        const item=hardware.find(h=>h.id===v.hardwareId);
        if (!item) throw new RuleError("Hardware lot not found.",404);
        if (next > plan.steps.indexOf("hardware")) throw new RuleError("Hardware QC is already closed.",409);
        const labels=hardwareChecks(item.kind);
        if (v.checks.length!==labels.length || (v.outcome==="pass" && !v.checks.every(Boolean)) ||
          (v.outcome==="fail" && v.checks.every(Boolean))) throw new RuleError("Complete the checklist and match the outcome.");
        if (v.outcome==="pass" && checks.filter(x=>x.hardware_id===item.id).at(-1)?.outcome==="fail" && !resolved(v))
          throw new RuleError("Record the cause, correction and verification before accepting a failed lot.");
        if (v.nonconformance && v.nonconformance.quantity>item.quantity)
          throw new RuleError("Affected quantity cannot exceed the hardware lot quantity.");
        return (await c.query(`INSERT INTO manufacturing_hardware_checks
          (tenant_id,hardware_id,outcome,checks,notes,root_cause,correction,verification,recorded_by,nonconformance)
          VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10::jsonb) RETURNING id`,
          [tenant,item.id,v.outcome,JSON.stringify(v.checks),v.notes,v.rootCause,v.correction,v.verification,user,
            v.nonconformance?JSON.stringify(v.nonconformance):null])).rows[0];
      }
      if (v.stepIndex!==next || next>=plan.steps.length) throw new RuleError("Complete the next step in sequence.",409);
      const step=plan.steps[next];
      let vChecklist: {templateId:string|null;reference:string;items:{topic:string;result:string}[]} | undefined;
      if (step!=="hardware") {
        const template=(await c.query(`SELECT id,reference,topics FROM manufacturing_templates
          WHERE tenant_id=$1 AND product_id=$2 AND stage=$3 ORDER BY version DESC LIMIT 1`,
          [tenant,plan.product_id,step])).rows[0];
        if ((template?.id||undefined)!==v.templateId) throw new RuleError("The product checklist changed. Reload and review it.",409);
        const topics:string[]=template?.topics||stageTopics[step]||[];
        if (!topics.length || v.checkResults.length!==topics.length ||
          (v.outcome==="pass" && (v.checkResults.includes("fail") || !v.checkResults.includes("pass"))) ||
          (v.outcome==="fail" && !v.checkResults.includes("fail")))
          throw new RuleError("Complete each checklist item and match the outcome.");
        vChecklist={templateId:template?.id||null,reference:v.reference,
          items:topics.map((topic,i)=>({topic,result:v.checkResults[i]}))};
      }
      if (["assembly_verify","packing"].includes(step) && !can("qc:approve"))
        throw new RuleError("QA manager verification is required for this step.",403);
      if (step==="assembly_verify" && events.filter(e=>plan.steps[e.step_index]==="assembly_fit" && e.outcome==="pass").at(-1)?.recorded_by===user)
        throw new RuleError("A different QA reviewer must verify assembly.",403);
      if (v.outcome==="na" && !(step==="hardware" && hardware.length===0))
        throw new RuleError("Only hardware with no applicable lots can be marked not applicable.");
      if (v.outcome==="na" && events.filter(e=>e.step_index===next).at(-1)?.outcome==="fail")
        throw new RuleError("Resolve the failed hardware checkpoint before continuing.");
      if (step==="hardware" && v.outcome==="fail" && !hardware.length)
        throw new RuleError("Register the affected hardware lot before recording a failure.");
      if (step==="hardware" && v.outcome==="pass" && (!hardware.length ||
        hardware.some(h=>checks.filter(x=>x.hardware_id===h.id).at(-1)?.outcome!=="pass")))
        throw new RuleError("Accept every hardware lot before closing this step.");
      if (v.outcome==="pass" && events.filter(e=>e.step_index===next).at(-1)?.outcome==="fail" && !resolved(v))
        throw new RuleError("Record root cause, correction and verification before closing a failed step.");
      if (v.inspectionId && !(await c.query("SELECT 1 FROM qc_inspections WHERE tenant_id=$1 AND id=$2 AND order_item_id=$3",
        [tenant,v.inspectionId,plan.order_item_id])).rowCount)
        throw new RuleError("Inspection does not belong to this order line.");
      if (step==="final" && v.outcome==="pass") {
        const inspection=await c.query(`SELECT 1 FROM qc_inspections WHERE tenant_id=$1 AND id=$2
          AND order_item_id=$3 AND stage='final' AND status='approved'`,[tenant,v.inspectionId||null,plan.order_item_id]);
        if (!inspection.rowCount) throw new RuleError("Link an approved Final QC inspection for this order line.");
      }
      let inspectionId=v.inspectionId;
      if ((step==="inline"||step==="midline") && v.outcome==="pass") {
        // These checkpoints close on the real inspection result, not on a tick.
        const line=await loadLineProcess(c,tenant,plan.order_item_id);
        const gate=line[step as "inline"|"midline"];
        if (gate.status!=="passed"||gate.drawingChanged) throw new RuleError(gate.status==="passed"
          ? "The drawing changed after this inspection. Repeat it on the new version."
          : (step==="inline"?line.blocked.midline:line.blocked.final)||`Complete ${step==="inline"?"Inline":"Midline"} QC for this order line first.`,409);
        inspectionId=gate.inspectionId!;
      }
      const saved=(await c.query(`INSERT INTO manufacturing_events
        (tenant_id,plan_id,step_index,outcome,notes,root_cause,correction,verification,inspection_id,recorded_by,checklist,nonconformance)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb) RETURNING id`,
        [tenant,plan.id,next,v.outcome,v.notes,v.rootCause,v.correction,v.verification,inspectionId,user,
          JSON.stringify(vChecklist||{reference:v.reference,items:[]}),v.nonconformance?JSON.stringify(v.nonconformance):null])).rows[0];
      // The packing check is what vouches for packing and labels on pieces that Final QC already cleared.
      if (step==="packing" && v.outcome==="pass") await c.query(`UPDATE qc_dispatch_clearances SET packaging_verified=true,labeling_verified=true,updated_at=now()
        WHERE tenant_id=$1 AND order_item_id=$2 AND status<>'revoked'`,[tenant,plan.order_item_id]);
      if (v.outcome!=="fail") await advanceRoute(c,tenant,plan.order_item_id,user);
      return saved;
    });
    await recordAuditEvent({tenantId:tenant,userId:user,actorRole:s.user.roleId,
      action:"MANUFACTURING_"+v.action.toUpperCase(),entityType:"manufacturing",entityId:result.id,changes:{action:v.action}});
    return NextResponse.json({success:true,...result}, {status:201});
  } catch (e) {
    if (e instanceof RuleError) return NextResponse.json({error:e.message},{status:e.status});
    // Choosing a supplier can fail in shared code, which reports a plain sentence.
    if (e instanceof Error && /supplier/i.test(e.message) && !("code" in e)) return NextResponse.json({error:e.message},{status:409});
    console.error("Manufacturing workflow error",e);
    return NextResponse.json({error:"Could not save the manufacturing record."},{status:500});
  }
}
