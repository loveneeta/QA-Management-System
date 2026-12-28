import { NextRequest, NextResponse } from "next/server";
import { withTenantContext } from "@/db";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export type QuickResult = { type: "product" | "order" | "inspection" | "complaint" | "capa"; id: string; title: string; detail: string; status: string | null; productId: string | null };

/** Find any record the signed-in person may open. */
export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user, can = (p: string) => !!isSuperAdmin || hasPermission(roleId, p);
  const q = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 80);
  if (q.length < 2) return reply({ results: [] });
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const results = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    const found: QuickResult[] = [];
    const add = async (sql: string, params: unknown[] = []) => { found.push(...(await client.query(sql, [tenantId, like, ...params])).rows); };
    if (can("orders:read")) await add(`SELECT 'order' AS type,o.id,o.order_number AS title,coalesce(c.name||', ','')||count(i.id)||' lines' AS detail,o.status,(array_agg(i.product_id ORDER BY i.created_at))[1] AS "productId"
      FROM production_orders o LEFT JOIN customers c ON c.id=o.customer_id AND c.tenant_id=o.tenant_id LEFT JOIN production_order_items i ON i.order_id=o.id AND i.tenant_id=o.tenant_id
      WHERE o.tenant_id=$1 AND concat_ws(' ',o.order_number,c.name) ILIKE $2 ESCAPE '\\' GROUP BY o.id,c.name ORDER BY o.created_at DESC LIMIT 6`);
    if (can("products:read")) await add(`SELECT 'product' AS type,id,name AS title,sku AS detail,NULL AS status,id AS "productId" FROM products
      WHERE tenant_id=$1 AND concat_ws(' ',sku,name,material) ILIKE $2 ESCAPE '\\' ORDER BY name LIMIT 6`);
    const all = can("qc:read_all") || can("reports:view_all") || can("reports:read_all");
    if (all || can("qc:read_assigned")) await add(`SELECT 'inspection' AS type,qi.id,qi.inspection_number AS title,p.name||', '||o.order_number AS detail,qi.status,qi.product_id AS "productId"
      FROM qc_inspections qi JOIN products p ON p.id=qi.product_id AND p.tenant_id=qi.tenant_id JOIN production_orders o ON o.id=qi.order_id AND o.tenant_id=qi.tenant_id
      WHERE qi.tenant_id=$1 AND concat_ws(' ',qi.inspection_number,o.order_number,p.name,p.sku) ILIKE $2 ESCAPE '\\' ${all ? "" : `AND ${assignedInspectionScope(roleId, 3)}`} ORDER BY qi.created_at DESC LIMIT 6`, all ? [] : [userId]);
    if (["QA_MANAGER", "COMPANY_ADMIN", "AUDITOR", "QA_INSPECTOR", "PRODUCTION_SUPERVISOR", "PRODUCTION_STAFF", "EMPLOYEE_REPORTER"].includes(roleId)) await add(`SELECT q.kind AS type,q.id,q.title,coalesce(o.order_number,'')||coalesce(', '||p.name,'') AS detail,q.status,q.product_id AS "productId"
      FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id LEFT JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id
      WHERE q.tenant_id=$1 AND concat_ws(' ',q.title,o.order_number) ILIKE $2 ESCAPE '\\' AND ($3::boolean OR q.owner_id=$4 OR (q.kind='complaint' AND q.reporter_id=$4)) ORDER BY q.created_at DESC LIMIT 6`,
      [["QA_MANAGER", "COMPANY_ADMIN", "AUDITOR"].includes(roleId), userId]);
    return found;
  });
  return reply({ results });
}
