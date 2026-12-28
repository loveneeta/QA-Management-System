import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, Refused } from "@/lib/api/handler";

const visit = z.object({ orderNumber: z.string().trim().min(1).max(100), plannedOn: z.string().date().nullable().optional(), inspector: z.string().trim().min(2).max(150), agency: z.string().trim().max(150).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() }).strict();

export const GET = (req: NextRequest) => handle(req, ["dispatch:read"], async (c, me) => ({ body: { visits: (await c.query(`SELECT b.id,b.order_id,o.order_number,o.status order_status,cu.name customer_name,b.planned_on::text,b.inspected_on::text,b.inspector,b.agency,b.result,b.report_no,b.notes,(b.result='pending' AND b.planned_on<current_date) late
    FROM buyer_inspections b JOIN production_orders o ON o.id=b.order_id AND o.tenant_id=b.tenant_id LEFT JOIN customers cu ON cu.id=o.customer_id AND cu.tenant_id=o.tenant_id WHERE b.tenant_id=$1 ORDER BY (b.result='pending') DESC,b.planned_on NULLS LAST,b.created_at DESC LIMIT 300`, [me.tenantId])).rows, canManage: me.can("buyer:manage") } }), { needsOperations: true });

export const POST = (req: NextRequest) => handle(req, ["buyer:manage"], async (c, me) => {
  const v = await body(req, visit, "Enter the order number and who is coming to inspect.");
  const order = (await c.query("SELECT id,status FROM production_orders WHERE tenant_id=$1 AND upper(order_number)=upper($2)", [me.tenantId, v.orderNumber])).rows[0];
  if (!order) throw new Refused("No order has this number.", 404);
  if (["completed", "cancelled"].includes(order.status)) throw new Refused(`This order is already ${order.status}.`, 409);
  if ((await c.query("SELECT 1 FROM buyer_inspections WHERE tenant_id=$1 AND order_id=$2 AND result='pending'", [me.tenantId, order.id])).rowCount) throw new Refused("This order already has a buyer inspection waiting. Edit that one.", 409);
  const id = (await c.query("INSERT INTO buyer_inspections(tenant_id,order_id,planned_on,inspector,agency,notes,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id", [me.tenantId, order.id, v.plannedOn || null, v.inspector, v.agency || null, v.notes || null, me.userId])).rows[0].id;
  return { body: { id }, status: 201, audit: { action: "BUYER_INSPECTION_PLANNED", entityType: "buyer_inspection", entityId: id, changes: v } };
}, { needsOperations: true });
