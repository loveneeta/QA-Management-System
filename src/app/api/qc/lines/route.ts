import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { orderStopped } from "@/lib/orders/status";
import { operationsReady } from "@/lib/operations/ready";
import { loadLineProcesses } from "@/lib/qc/line-process-db";

const LIMIT = 200;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Open order lines with the state of every quality gate, for the Inline and Midline boards. */
export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !["qc:read_all", "qc:read_assigned", "reports:view_all", "reports:read_all"].some((p) => hasPermission(roleId, p)))
    return reply({ error: "Your role cannot view inspections." }, 403);
  const search = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 100);
  // Every word must match, so "PO-28 LOT-001" finds one lot of one order.
  const like = search.split(/\s+/).filter(Boolean).map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);

  const data = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    // Every order here has an open line, so the first orders by due date are enough to fill the board. A search looks at all of them.
    // Drawings are looked up last, for the lines shown.
    const rows = (await client.query(
      `WITH due AS ${search ? "NOT" : ""} MATERIALIZED (SELECT o.* FROM production_orders o WHERE o.tenant_id=$1 AND o.status NOT IN ('completed','cancelled','dispatched')
         ${search ? "" : `AND EXISTS (SELECT 1 FROM production_order_items x WHERE x.tenant_id=$1 AND x.order_id=o.id AND x.dispatched_quantity<x.ordered_quantity)
         ORDER BY o.target_dispatch_date NULLS LAST,o.created_at,o.id LIMIT ${LIMIT + 1}`}),
       page AS MATERIALIZED (SELECT oi.id,oi.order_id,oi.product_id,oi.ordered_quantity,oi.batch_number,oi.status,po.status order_status,po.order_number,po.priority,
              po.target_dispatch_date::date::text target_dispatch_date,p.sku,p.name product_name,
              row_number() OVER (ORDER BY po.target_dispatch_date NULLS LAST,po.created_at,po.id,oi.created_at,oi.batch_number NULLS FIRST,oi.id) place
       FROM due po JOIN production_order_items oi ON oi.order_id=po.id AND oi.tenant_id=po.tenant_id
       JOIN products p ON p.id=oi.product_id AND p.tenant_id=oi.tenant_id
       WHERE oi.tenant_id=$1 AND oi.dispatched_quantity<oi.ordered_quantity
         AND ($2='' OR concat_ws(' ',po.order_number,p.sku,p.name,oi.batch_number) ILIKE ALL($3::text[]))
       ORDER BY po.target_dispatch_date NULLS LAST,po.created_at,po.id,oi.created_at,oi.batch_number NULLS FIRST,oi.id LIMIT ${LIMIT + 1})
       SELECT page.*,d.drawing_number,d.version drawing_version FROM page
       LEFT JOIN LATERAL (SELECT drawing_number,version FROM product_drawings pd WHERE pd.tenant_id=$1 AND pd.product_id=page.product_id
         AND pd.is_current ORDER BY pd.created_at DESC LIMIT 1) d ON true ORDER BY page.place`, [tenantId, search, like])).rows;
    const visible = rows.slice(0, LIMIT);
    const made = await operationsReady(client) ? new Map((await client.query("SELECT order_item_id,sum(quantity)::int n FROM production_logs WHERE tenant_id=$1 AND order_item_id=ANY($2::uuid[]) GROUP BY 1", [tenantId, visible.map((r) => r.id)])).rows.map((r) => [r.order_item_id, Number(r.n)])) : new Map<string, number>();
    const processes = await loadLineProcesses(client, tenantId, visible.map((r) => r.id));
    // Inspectors open their own inspections and supervisors those on their floors, so the board links only to those.
    const ids = [...new Set([...processes.values()].flatMap((p) => [p.inline, p.midline].flatMap((g) => [g.inspectionId, g.openReinspectionId])).filter((x): x is string => !!x))];
    const all = isSuperAdmin || ["qc:read_all", "reports:view_all", "reports:read_all"].some((p) => hasPermission(roleId, p));
    const openable = (await client.query(`SELECT qi.id,qi.inspector_id FROM qc_inspections qi WHERE qi.tenant_id=$1 AND qi.id=ANY($2::uuid[]) ${all ? "" : `AND ${assignedInspectionScope(roleId, 3)}`}`, all ? [tenantId, ids] : [tenantId, ids, userId])).rows;
    return { openable: openable.map((r) => r.id), mine: openable.filter((r) => r.inspector_id === userId).map((r) => r.id), lines: visible.map((r) => { const process = processes.get(r.id)!, stopped = orderStopped({ order_number: r.order_number, status: r.order_status }); return { ...r, made: made.get(r.id) ?? null, process: stopped ? { ...process, blocked: { inline: stopped, midline: stopped, final: stopped } } : process }; }), hasMore: rows.length > LIMIT };
  });
  return reply(data);
}
