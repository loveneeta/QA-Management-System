import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { tell } from "@/lib/notify";
import { deriveOrderStatus } from "@/lib/orders/status";
import { unclearedQuantity } from "@/lib/qc/line-process-db";

const scopeFields = { salesOrderNumber: z.string().trim().max(100).nullable().optional(), productionStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() };
const updateOrderSchema = z.object({
  ...scopeFields,
  /** Production and dispatch statuses follow from inspections and shipments. People can only pause, resume, or end an order. */
  status: z.enum(["on_hold", "active", "cancelled", "completed"]).optional(),
  reason: z.string().trim().max(1000).optional(),
  priority: z.enum(["standard", "rush", "urgent"]).optional(),
  targetDispatchDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional(),
  customerId: z.string().uuid().nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
  items: z.array(z.object({ id: z.string().uuid(), orderedQuantity: z.number().int().positive().max(2_000_000_000) }).strict()).max(500).optional(),
});
class OrderRule extends Error {}
// Dispatch dates were stored at midnight UTC or at local midnight over time. Half a day later, both fall on the day that was meant.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: orderId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "orders:read")) {
    return NextResponse.json({ error: "Your role cannot view orders." }, { status: 403 });
  }

  const order = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT po.id, po.order_number, po.order_date, po.target_dispatch_date,
                po.priority, po.status, po.notes, po.created_at, po.updated_at, ((po.target_dispatch_date + interval '12 hours') AT TIME ZONE 'UTC')::date::text AS due,
                to_jsonb(po)->>'sales_order_number' AS sales_order_number, to_jsonb(po)->>'production_start_date' AS production_start_date,
                c.id AS customer_id, c.name AS customer_name, c.code AS customer_code, c.contact_email,
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', poi.id,
                      'productId', poi.product_id,
                      'productName', p.name,
                      'sku', p.sku,
                      'material', p.material,
                      'orderedQuantity', poi.ordered_quantity,
                      'clearedQuantity', poi.final_qc_cleared_quantity,
                      'dispatchedQuantity', poi.dispatched_quantity,
                      'batchNumber', poi.batch_number,
                      'status', poi.status
                    ) ORDER BY poi.created_at, poi.batch_number NULLS FIRST, poi.id
                  ) FILTER (WHERE poi.id IS NOT NULL), '[]'::json
                ) AS items
         FROM production_orders po
         LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = po.tenant_id
         LEFT JOIN production_order_items poi ON poi.order_id = po.id AND poi.tenant_id = po.tenant_id
         LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = po.tenant_id
         WHERE po.tenant_id = $1 AND po.id = $2
         GROUP BY po.id, to_jsonb(po), po.order_number, po.order_date, po.target_dispatch_date,
                  po.priority, po.status, po.notes, po.created_at, po.updated_at,
                  c.id, c.name, c.code, c.contact_email`,
        [session.user.tenantId, orderId]
      );
      return res.rows[0] || null;
    }
  );

  if (!order) {
    return NextResponse.json({ error: "Order not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ success: true, order });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: orderId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "orders:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  if (["cancelled", "completed"].includes(data.status || "") && !session.user.isSuperAdmin && !hasPermission(session.user.roleId, "orders:end"))
    return NextResponse.json({ error: "Only a company admin can cancel an order or close it short." }, { status: 403 });
  const { tenantId, userId } = session.user as { tenantId: string; userId: string };
  let updated;
  try {
    updated = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async (client) => {
      const order = (await client.query("SELECT id,order_number,status,priority,notes,customer_id,((target_dispatch_date + interval '12 hours') AT TIME ZONE 'UTC')::date::text due FROM production_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE", [orderId, tenantId])).rows[0];
      if (!order) return null;
      const items = (await client.query("SELECT id,ordered_quantity,final_qc_cleared_quantity cleared,dispatched_quantity sent FROM production_order_items WHERE tenant_id=$1 AND order_id=$2 FOR UPDATE", [tenantId, orderId])).rows;
      const shipped = items.some((i) => i.sent > 0);
      if (["completed", "cancelled"].includes(order.status)) throw new OrderRule(`This order is already ${order.status}.`);
      if (["cancelled", "completed"].includes(data.status || "") && (data.reason?.length || 0) < 5) throw new OrderRule(data.status === "cancelled" ? "Say why this order is cancelled." : "Say why this order closes short.");

      if (data.customerId && !(await client.query("SELECT 1 FROM customers WHERE tenant_id=$1 AND id=$2", [tenantId, data.customerId])).rowCount) throw new OrderRule("Customer not found in this company.");
      for (const change of data.items || []) {
        const item = items.find((i) => i.id === change.id);
        if (!item) throw new OrderRule("That line is not on this order.");
        if (change.orderedQuantity === item.ordered_quantity) continue;
        // Pieces already cleared, being checked or in repair cannot be taken off the order.
        const used = item.ordered_quantity - Math.max(0, await unclearedQuantity(client, tenantId, item.id));
        if (change.orderedQuantity < used) throw new OrderRule(`${used} pieces of this line are already cleared, in a check or in repair, so the quantity cannot go below that.`);
        await client.query("UPDATE production_order_items SET ordered_quantity=$3 WHERE tenant_id=$1 AND id=$2", [tenantId, item.id, change.orderedQuantity]);
      }
      const due = data.targetDispatchDate?.slice(0, 10);
      if (data.salesOrderNumber !== undefined || data.productionStartDate !== undefined) {
        if (await scopeReady(client)) {
          if (data.productionStartDate && data.productionStartDate > (due || order.due)) throw new OrderRule("Production must start before the dispatch date.");
          await client.query("UPDATE production_orders SET sales_order_number=CASE WHEN $3 THEN $4 ELSE sales_order_number END,production_start_date=CASE WHEN $5 THEN $6::date ELSE production_start_date END WHERE tenant_id=$1 AND id=$2",
            [tenantId, orderId, data.salesOrderNumber !== undefined, data.salesOrderNumber || null, data.productionStartDate !== undefined, data.productionStartDate || null]);
        } else if (data.salesOrderNumber || data.productionStartDate) throw new OrderRule(`Sales order number and start date: ${NOT_READY}`);
      }
      if (due && due !== order.due) {
        const packing = (await client.query("SELECT max(st.planned_date)::text d FROM production_stage_tasks st JOIN production_order_items i ON i.id=st.order_item_id AND i.tenant_id=st.tenant_id WHERE st.tenant_id=$1 AND i.order_id=$2 AND st.stage<>'dispatch'", [tenantId, orderId])).rows[0].d;
        if (packing && due < packing) throw new OrderRule(`Packing is planned for ${packing}. Move it first, or choose a later dispatch date.`);
        // The dispatch task and the order must always show the same date.
        await client.query("UPDATE production_stage_tasks st SET planned_date=$3,delay_reason=coalesce($4,delay_reason),updated_by=$5,updated_at=now() FROM production_order_items i WHERE st.tenant_id=$1 AND st.order_item_id=i.id AND i.tenant_id=$1 AND i.order_id=$2 AND st.stage='dispatch'", [tenantId, orderId, due, data.reason || null, userId]);
      }

      let status: string = order.status;
      if (data.status === "on_hold") { if (order.status === "on_hold") throw new OrderRule("This order is already on hold."); status = "on_hold"; }
      else if (data.status === "active") { if (order.status !== "on_hold") throw new OrderRule("This order is not on hold."); status = await deriveOrderStatus(client, tenantId, orderId); }
      else if (data.status === "cancelled") { if (shipped) throw new OrderRule("Pieces have already been dispatched, so close this order short instead of cancelling it."); status = "cancelled"; }
      else if (data.status === "completed") { if (!shipped) throw new OrderRule("Nothing has been dispatched yet. Cancel the order instead."); status = "completed"; }
      // A changed quantity can finish or reopen a stage of the order.
      else if (data.items?.length && order.status !== "on_hold") status = await deriveOrderStatus(client, tenantId, orderId);

      const missing = items.reduce((n, i) => n + Math.max(0, i.ordered_quantity - i.sent), 0);
      const base = data.notes === undefined ? order.notes : data.notes || null;
      const ending = data.status === "completed" ? `Closed ${missing} pieces short: ${data.reason}` : data.status === "cancelled" ? `Cancelled: ${data.reason}` : data.status === "on_hold" && data.reason ? `On hold: ${data.reason}` : null;
      const row = (await client.query(`UPDATE production_orders SET status=$3,priority=coalesce($4,priority),target_dispatch_date=coalesce($5::date::timestamp AT TIME ZONE 'UTC',target_dispatch_date),
          customer_id=CASE WHEN $6::boolean THEN $7::uuid ELSE customer_id END,notes=$8,updated_at=now() WHERE id=$1 AND tenant_id=$2
        RETURNING id,order_number,target_dispatch_date,priority,status,notes,customer_id,updated_at`,
        [orderId, tenantId, status, data.priority || null, due || null, data.customerId !== undefined, data.customerId || null, [base, ending].filter(Boolean).join("\n") || null])).rows[0];
      if (status !== order.status && ["on_hold", "cancelled"].includes(status)) {
        const people = (await client.query(`SELECT st.assigned_to u FROM production_stage_tasks st JOIN production_order_items i ON i.id=st.order_item_id WHERE st.tenant_id=$1 AND i.order_id=$2
          UNION SELECT inspector_id FROM qc_inspections WHERE tenant_id=$1 AND order_id=$2 AND status IN ('draft','assigned','in_progress') UNION SELECT assigned_to_user_id FROM rework_orders WHERE tenant_id=$1 AND order_id=$2 AND rework_status NOT IN ('closed','rejected','reinspection_passed')`, [tenantId, orderId])).rows.map((r) => r.u);
        await tell(client, tenantId, userId, { users: people, roles: ["QA_MANAGER"] }, `Order ${order.order_number} is ${status === "on_hold" ? "on hold" : "cancelled"}${data.reason ? `: ${data.reason.slice(0, 160)}` : "."}`, { type: "order", id: orderId }, `${status}:${row.updated_at.toISOString()}`);
      }
      return { order: row, before: { status: order.status, priority: order.priority, due: order.due, customerId: order.customer_id, items: items.map((i) => [i.id, i.ordered_quantity]) } };
    });
  } catch (error) {
    if (error instanceof OrderRule) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
  if (!updated) return NextResponse.json({ error: "Order not found in this company." }, { status: 404 });

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: data.status ? "ORDER_STATUS_UPDATED" : "ORDER_UPDATED",
    entityType: "production_order",
    entityId: orderId,
    changes: { orderNumber: updated.order.order_number, ...data, before: updated.before },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, order: updated.order });
}
