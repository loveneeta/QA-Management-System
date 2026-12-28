import { NextRequest, NextResponse } from "next/server";
import { withTenantContext } from "@/db";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { loadLineProcesses } from "@/lib/qc/line-process-db";
import { REPORT_STAGES } from "@/lib/qc/inspection-report";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const words = (s: string) => s.replaceAll("_", " ");
/** Every record is described the same way, so one pop-up can show any of them. */
export type QuickCard = { type: "product" | "order" | "inspection"; id: string; kind: string; title: string; subtitle: string; status: string | null; productId: string | null; facts: [string, string][];
  list: { title: string; empty: string; rows: { type: "product" | "order" | "inspection" | null; id: string; title: string; detail: string; status: string | null; productId: string | null }[] };
  actions: { label: string; href: string; primary?: boolean; newTab?: boolean }[] };
const NEXT = { materials: "Waiting for materials", inline: "Inline QC next", midline: "Midline QC next", final: "Final QC next" } as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ type: string; id: string }> }) {
  const { type, id } = await params;
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) || !["product", "order", "inspection"].includes(type)) return reply({ error: "This record cannot be opened." }, 400);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user, can = (p: string) => !!isSuperAdmin || hasPermission(roleId, p);
  const all = can("qc:read_all") || can("reports:view_all") || can("reports:read_all"), inspections = all || can("qc:read_assigned");
  if (!(type === "product" ? can("products:read") : type === "order" ? can("orders:read") : inspections)) return reply({ error: "Your role cannot open this record." }, 403);
  const facts = (list: [string, unknown][]) => list.filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, String(v)] as [string, string]);

  const card = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client): Promise<QuickCard | null> => {
    const one = async (sql: string, extra: unknown[] = []) => (await client.query(sql, [tenantId, id, ...extra])).rows;
    const recent = async (where: string) => inspections ? (await one(`SELECT 'inspection' AS type,qi.id,qi.inspection_number AS title,to_char(coalesce(qi.submitted_at,qi.created_at),'DD Mon YYYY')||', '||qi.accepted_quantity||' of '||qi.inspected_quantity||' good' AS detail,qi.status,qi.product_id AS "productId"
      FROM qc_inspections qi WHERE qi.tenant_id=$1 AND ${where} ${all ? "" : `AND ${assignedInspectionScope(roleId, 3)}`} ORDER BY qi.created_at DESC LIMIT 6`, all ? [] : [userId])) : [];
    if (type === "product") {
      const [p] = await one(`SELECT p.*,c.name category,d.drawing_number,d.version FROM products p LEFT JOIN product_categories c ON c.id=p.category_id AND c.tenant_id=p.tenant_id
        LEFT JOIN LATERAL (SELECT drawing_number,version FROM product_drawings x WHERE x.tenant_id=p.tenant_id AND x.product_id=p.id AND x.is_current ORDER BY x.created_at DESC LIMIT 1) d ON true WHERE p.tenant_id=$1 AND p.id=$2`);
      if (!p) return null;
      const size = [p.length_mm, p.width_mm, p.height_mm];
      return { type, id, kind: "Product", title: p.name, subtitle: p.sku, status: p.status, productId: id, facts: facts([["Category", p.category], ["Size", size.every(Boolean) ? `${size.join(" × ")} mm` : null], ["Tolerance", p.tolerance_mm ? `± ${Number(p.tolerance_mm)} mm` : null],
        ["Material", p.material], ["Finish", p.finish], ["Weight", p.weight_kg ? `${Number(p.weight_kg)} kg` : null], ["Drawing", p.drawing_number ? `${p.drawing_number} ${p.version}` : "None uploaded"]]),
        list: { title: "Latest inspections", empty: "Not inspected yet.", rows: await recent("qi.product_id=$2") }, actions: [{ label: "Open drawing and details", href: `/products?product=${id}`, primary: true }] };
    }
    if (type === "order") {
      const [o] = await one(`SELECT o.*,o.target_dispatch_date::date::text due,c.name customer FROM production_orders o LEFT JOIN customers c ON c.id=o.customer_id AND c.tenant_id=o.tenant_id WHERE o.tenant_id=$1 AND o.id=$2`);
      if (!o) return null;
      const items = await one(`SELECT i.id,i.product_id,i.ordered_quantity,i.final_qc_cleared_quantity cleared,i.dispatched_quantity sent,p.name,p.sku FROM production_order_items i JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id WHERE i.tenant_id=$1 AND i.order_id=$2 ORDER BY i.created_at,i.id`);
      const gates = await loadLineProcesses(client, tenantId, items.map((i) => i.id)), sum = (k: string) => items.reduce((n, i) => n + i[k], 0);
      return { type, id, kind: "Order", title: o.order_number, subtitle: o.customer || "No customer", status: o.status, productId: items[0]?.product_id || null, facts: facts([["Dispatch date", o.due], ["Priority", o.priority], ["Pieces", sum("ordered_quantity")], ["Cleared", sum("cleared")], ["Dispatched", sum("sent")], ["Notes", o.notes]]),
        list: { title: "Products on this order", empty: "No products.", rows: items.map((i) => ({ type: "product" as const, id: i.product_id, title: i.name, detail: `${i.sku}, ${i.ordered_quantity} pieces`, status: i.cleared >= i.ordered_quantity ? "cleared" : NEXT[gates.get(i.id)!.current], productId: i.product_id })) },
        actions: [...(can("orders:manage") ? [{ label: "Edit order", href: `/orders?order=${id}` }] : []), { label: "Print lot labels", href: `/api/orders/${id}/labels`, newTab: true }, { label: "Follow in manufacturing", href: `/manufacturing?${new URLSearchParams({ search: o.order_number })}`, primary: true }, { label: "Trace order", href: `/operations?${new URLSearchParams({ view: "trace", q: o.order_number })}` }] };
    }
    const [i] = await one(`SELECT qi.*,p.name product_name,p.sku,o.order_number,u.full_name inspector,d.drawing_number,d.version FROM qc_inspections qi JOIN products p ON p.id=qi.product_id AND p.tenant_id=qi.tenant_id JOIN production_orders o ON o.id=qi.order_id AND o.tenant_id=qi.tenant_id
      LEFT JOIN users u ON u.id=qi.inspector_id LEFT JOIN product_drawings d ON d.id=qi.drawing_id AND d.tenant_id=qi.tenant_id WHERE qi.tenant_id=$1 AND qi.id=$2 ${all ? "" : `AND ${assignedInspectionScope(roleId, 3)}`}`, all ? [] : [userId]);
    if (!i) return null;
    const defects = await one("SELECT id,piece_number,description,severity FROM qc_defects WHERE tenant_id=$1 AND inspection_id=$2 ORDER BY piece_number,created_at LIMIT 8"), done = !["draft", "assigned", "in_progress"].includes(i.status);
    return { type: "inspection", id, kind: REPORT_STAGES[i.stage] || "Inspection", title: i.product_name, subtitle: `${i.inspection_number}, ${i.order_number}`, status: i.status, productId: i.product_id, facts: facts([["Checked", `${i.inspected_quantity} pieces`], ...(done ? [["Good", i.accepted_quantity], ["To repair", i.rework_quantity], ["Scrap", i.rejected_quantity]] as [string, unknown][] : []),
      ["Inspector", i.inspector], ["Drawing", i.drawing_number ? `${i.drawing_number} ${i.version}` : null], ["Submitted", i.submitted_at ? new Date(i.submitted_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null]]),
      list: { title: "Defects", empty: done ? "None found." : "None logged yet.", rows: defects.map((d) => ({ type: null, id: d.id, title: d.description, detail: `Piece ${d.piece_number}`, status: d.severity, productId: null })) },
      actions: [...(done ? [{ label: "Report", href: `/qc/inspection/${id}/report`, primary: true }, { label: "PDF", href: `/api/qc/inspections/${id}/report?format=pdf`, newTab: true }] : []), { label: done ? "Open inspection" : "Continue inspection", href: `/qc/inspection/${id}`, primary: !done }] };
  });
  return card ? reply({ card: { ...card, status: card.status && words(card.status) } }) : reply({ error: "This record was not found, or you do not have access to it." }, 404);
}
