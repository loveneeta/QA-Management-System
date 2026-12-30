import type { PoolClient } from "pg";
import { z } from "zod";
import { createManufacturingPlan, routeSteps, routingSchema, stageTaskRoles } from "@/lib/manufacturing";
import { NOT_READY } from "@/lib/operations/ready";
import { MAX_LOTS, planLots } from "@/lib/orders/lots";
import { scopeReady } from "@/lib/scope/ready";

/** A reason the person can act on. */
export class OrderError extends Error {}
const stageSchedule = z.object({
  assembly_fit: z.string().date(), polishing: z.string().date().optional(),
  packing: z.string().date(), dispatch: z.string().date(),
});
const stageAssignments = z.object({
  assembly_fit: z.string().uuid(), polishing: z.string().uuid().optional(),
  packing: z.string().uuid(), dispatch: z.string().uuid(),
});
export const scheduledStages = ["assembly_fit", "polishing", "packing", "dispatch"] as const;

const orderItemInputSchema = z.object({
  productId: z.string().uuid(),
  orderedQuantity: z.number().int().positive().max(2_000_000_000),
  /** Splits a large line into lots of this many pieces. Each lot gets its own checks. */
  lotSize: z.number().int().positive().optional(),
  batchNumber: z.string().max(100).optional(),
  routing: routingSchema,
});

const scopeFields = { salesOrderNumber: z.string().trim().max(100).nullable().optional(), productionStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() };
export const createOrderSchema = z.object({
  ...scopeFields,
  customerId: z.string().uuid().optional(),
  orderNumber: z.string().min(2).max(100),
  targetDispatchDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)),
  priority: z.enum(["standard", "rush", "urgent"]).default("standard"),
  notes: z.string().optional(),
  items: z.array(orderItemInputSchema).min(1),
  stageDates: stageSchedule,
  stageAssignees: stageAssignments,
}).superRefine((value, ctx) => {
  const dates = scheduledStages.map(stage => value.stageDates[stage]).filter((date):date is string=>!!date);
  if (dates.some((date, index) => index > 0 && date < dates[index-1]))
    ctx.addIssue({ code: "custom", path: ["stageDates"], message: "Stage dates must follow production order." });
  if (value.productionStartDate && value.productionStartDate > value.targetDispatchDate.slice(0,10))
    ctx.addIssue({ code: "custom", path: ["productionStartDate"], message: "Production must start before the dispatch date." });
  if (value.stageDates.dispatch !== value.targetDispatchDate.slice(0,10))
    ctx.addIssue({ code: "custom", path: ["stageDates","dispatch"], message: "Dispatch stage date must match target dispatch date." });
  const lots = value.items.map(item => item.lotSize ? Math.ceil(item.orderedQuantity / item.lotSize) : 1);
  if (lots.reduce((sum, n) => sum + n, 0) > MAX_LOTS)
    ctx.addIssue({ code: "custom", path: ["items"], message: `An order can have up to ${MAX_LOTS} lots. Use a larger lot size.` });
  if(value.items.some(item=>routeSteps(item.routing).includes("polishing")) &&
    (!value.stageDates.polishing||!value.stageAssignees.polishing))
    ctx.addIssue({code:"custom",path:["stageDates","polishing"],message:"Polishing date and employee required for in-house finishing."});
});


/** Creates one order with its lines, routes and stage tasks. Used by the order form and by the Excel import. */
export async function createOrder(client: PoolClient, { tenantId, userId }: { tenantId: string; userId: string }, data: z.infer<typeof createOrderSchema>) {
  const { customerId, orderNumber, targetDispatchDate, priority, notes, items, stageDates, stageAssignees, salesOrderNumber, productionStartDate } = data;
  // 1. Verify customer belongs to tenant if provided
  if (customerId) {
    const custCheck = await client.query(
      "SELECT id FROM customers WHERE id = $1 AND tenant_id = $2",
      [customerId, tenantId]
    );
    if (custCheck.rows.length === 0) {
      throw new OrderError("Customer not found in this company.");
    }
  }

  // 2. Verify all products belong to this tenant
  for (const item of items) {
    const prodCheck = await client.query(
      "SELECT id, sku, status FROM products WHERE id = $1 AND tenant_id = $2",
      [item.productId, tenantId]
    );
    if (prodCheck.rows.length === 0) {
      throw new OrderError(`Product ${item.productId} does not belong to this company.`);
    }
    if (prodCheck.rows[0].status !== "active") throw new OrderError(`${prodCheck.rows[0].sku} is no longer in use. Make it active again before ordering it.`);
  }
  const assignees = [...new Set(Object.values(stageAssignees).filter((value):value is string=>!!value))];
  const active = await client.query(`SELECT tm.user_id,tm.role_id FROM tenant_memberships tm JOIN users u ON u.id=tm.user_id
    WHERE tm.tenant_id=$1 AND tm.user_id=ANY($2::uuid[]) AND tm.status='active' AND u.status='active'`,
    [tenantId, assignees]);
  if (active.rowCount !== assignees.length) throw new OrderError("Select active employees in this company for every stage.");
  for(const stage of scheduledStages){
    if(stage==="polishing"&&!items.some(item=>routeSteps(item.routing).includes("polishing")))continue;
    const member=active.rows.find(row=>row.user_id===stageAssignees[stage]);
    if(!member || !stageTaskRoles[stage].includes(member.role_id))
      throw new OrderError(`Selected employee cannot perform ${stage.replaceAll("_"," ")} work.`);
  }

  // 3. Insert order
  const orderRes = await client.query(
    `INSERT INTO production_orders (
       tenant_id, customer_id, order_number, target_dispatch_date, priority, status, notes
     ) VALUES ($1, $2, $3, $4, $5, $7, $6)
     RETURNING id, order_number, order_date, target_dispatch_date, priority, status, notes, created_at`,
    [
      tenantId,
      customerId || null,
      orderNumber.toUpperCase(),
      new Date(targetDispatchDate),
      priority,
      notes || null,
      items.some((item) => item.routing.sourcing === "in_house") ? "pending_inline_qc" : "in_production",
    ]
  );
  const createdOrder = orderRes.rows[0];
  if (salesOrderNumber || productionStartDate) {
    if (!(await scopeReady(client))) throw new OrderError(`Sales order number and start date: ${NOT_READY}`);
    await client.query("UPDATE production_orders SET sales_order_number=$3,production_start_date=$4 WHERE tenant_id=$1 AND id=$2", [tenantId, createdOrder.id, salesOrderNumber || null, productionStartDate || null]);
  }

  // 4. Insert items
  const createdItems = [];
  for (const item of items) {
    const lots = planLots(item.orderedQuantity, item.lotSize, item.batchNumber);
    const itemRes = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       SELECT $1, $2, $3, lot.quantity, lot.batch, $6 FROM unnest($4::int[], $5::text[]) WITH ORDINALITY lot(quantity, batch, n) ORDER BY lot.n
       RETURNING id, product_id, ordered_quantity, batch_number, status`,
      [
        tenantId,
        createdOrder.id,
        item.productId,
        lots.map((lot) => lot.quantity),
        lots.map((lot) => lot.batchNumber),
        // Supplier-made lines have no first pieces for us to clear.
        item.routing.sourcing === "in_house" ? "pending_inline_qc" : "in_production",
      ]
    );
    const lineIds = itemRes.rows.map((row) => row.id);
    const planId = await createManufacturingPlan(client, tenantId, userId,
      lineIds[0], item.productId, item.routing);
    // Every other lot follows the same route.
    if (lineIds.length > 1) await client.query(
      `INSERT INTO manufacturing_plans (tenant_id,order_item_id,product_id,sourcing,entry_stage,supplier_name,steps,created_by,supplier_id)
       SELECT m.tenant_id,line.id,m.product_id,m.sourcing,m.entry_stage,m.supplier_name,m.steps,m.created_by,m.supplier_id
       FROM manufacturing_plans m CROSS JOIN unnest($3::uuid[]) line(id) WHERE m.tenant_id=$1 AND m.id=$2`,
      [tenantId, planId, lineIds.slice(1)]);
    const steps = routeSteps(item.routing);
    for (const stage of scheduledStages) {
      if (stage !== "dispatch" && !steps.includes(stage)) continue;
      await client.query(`INSERT INTO production_stage_tasks
        (tenant_id,order_item_id,stage,planned_date,assigned_to,updated_by) SELECT $1,line.id,$3,$4,$5,$6 FROM unnest($2::uuid[]) line(id)`,
        [tenantId,lineIds,stage,stageDates[stage],stageAssignees[stage],userId]);
    }
    createdItems.push(...itemRes.rows);
  }

  return {
    ...createdOrder,
    items: createdItems,
  };
}
