import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, Refused } from "@/lib/api/handler";
import { productionRoom } from "@/lib/operations/production";
import { orderStopped } from "@/lib/orders/status";
import { readPage } from "@/lib/paging";
import { loadLineProcess } from "@/lib/qc/line-process-db";

const entry = z.object({ orderItemId: z.string().uuid(), date: z.string().date(), quantity: z.number().int().min(1).max(10_000_000), notes: z.string().trim().max(500).nullable().optional() }).strict();

export const GET = (req: NextRequest) => handle(req, ["orders:read"], async (c, me) => {
  const { q, like } = readPage(req.nextUrl.searchParams);
  // Each order has at least one line, so 200 orders are enough for 200 lines. A search looks at every order.
  const lines = (await c.query(`WITH due AS ${q ? "NOT" : ""} MATERIALIZED (SELECT x.* FROM production_orders x WHERE x.tenant_id=$1 AND x.status NOT IN ('completed','cancelled','draft')
      ${q ? "" : "AND EXISTS (SELECT 1 FROM production_order_items y WHERE y.tenant_id=$1 AND y.order_id=x.id) ORDER BY x.target_dispatch_date NULLS LAST,x.created_at,x.id LIMIT 200"}),
    page AS MATERIALIZED (SELECT i.id,i.order_id,i.product_id,i.batch_number,i.ordered_quantity,o.order_number,o.status order_status,o.target_dispatch_date,p.name product_name,p.sku,i.status,row_number() OVER (ORDER BY o.target_dispatch_date NULLS LAST,o.created_at,o.id,i.created_at,i.batch_number NULLS FIRST,i.id) place
    FROM due o JOIN production_order_items i ON i.order_id=o.id AND i.tenant_id=o.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
    WHERE i.tenant_id=$1 AND ($2='' OR concat_ws(' ',o.order_number,p.name,p.sku,i.batch_number) ILIKE $3 ESCAPE '\\')
    ORDER BY o.target_dispatch_date NULLS LAST,o.created_at,o.id,i.created_at,i.batch_number NULLS FIRST,i.id LIMIT 200)
    SELECT page.*,l.* FROM page CROSS JOIN LATERAL (SELECT coalesce(sum(x.quantity),0)::int made,coalesce(sum(x.quantity) FILTER (WHERE x.log_date=current_date),0)::int today,max(x.log_date)::text last_date,count(DISTINCT x.log_date)::int days
      FROM production_logs x WHERE x.tenant_id=$1 AND x.order_item_id=page.id) l ORDER BY page.place`, [me.tenantId, q, like])).rows;
  const logs = (await c.query(`SELECT l.id,l.order_item_id,l.log_date::text date,l.quantity,l.notes,u.full_name by FROM production_logs l LEFT JOIN users u ON u.id=l.created_by WHERE l.tenant_id=$1 AND l.order_item_id=ANY($2::uuid[]) ORDER BY l.log_date DESC,l.created_at DESC LIMIT 1000`, [me.tenantId, lines.map((l) => l.id)])).rows;
  const days = (await c.query("SELECT log_date::text date,sum(quantity)::int quantity FROM production_logs WHERE tenant_id=$1 AND log_date>current_date-14 GROUP BY 1 ORDER BY 1", [me.tenantId])).rows;
  return { body: { lines, logs, days, canLog: me.can("production:log") } };
}, { needsOperations: true });

export const POST = (req: NextRequest) => handle(req, ["production:log"], async (c, me) => {
  const v = await body(req, entry, "Choose a line, a date and how many pieces were made.");
  const order = (await c.query("SELECT o.order_number,o.status,$3::date>current_date future FROM production_order_items i JOIN production_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id WHERE i.tenant_id=$1 AND i.id=$2", [me.tenantId, v.orderItemId, v.date])).rows[0];
  if (!order) throw new Refused("Order line not found.", 404);
  const stopped = orderStopped(order); if (stopped) throw new Refused(stopped, 409);
  if (order.future) throw new Refused("The date is in the future.");
  // Production starts once the first pieces are cleared. The first pieces themselves are part of that check.
  const line = await loadLineProcess(c, me.tenantId, v.orderItemId);
  if (!["passed", "not_required"].includes(line.inline.status)) throw new Refused("Production is on hold until Inline QC has cleared the first pieces.", 409);
  const room = (await productionRoom(c, me.tenantId, v.orderItemId))!;
  if (v.quantity > room.room) throw new Refused(room.room ? `Only ${room.room} pieces are left to make on this line.` : "Every piece on this line is already logged.", 409);
  const id = (await c.query("INSERT INTO production_logs(tenant_id,order_item_id,log_date,quantity,notes,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [me.tenantId, v.orderItemId, v.date, v.quantity, v.notes || null, me.userId])).rows[0].id;
  return { body: { id }, status: 201, audit: { action: "PRODUCTION_LOGGED", entityType: "production_log", entityId: id, changes: { orderNumber: order.order_number, ...v } } };
}, { needsOperations: true });
