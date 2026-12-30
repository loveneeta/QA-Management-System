import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await getSession(token) : null;
  if (!session?.user.tenantId) return NextResponse.json({ error: "Sign in to search." }, { status: 401 });
  const { tenantId, userId, roleId } = session.user;
  if (!["QA_MANAGER","COMPANY_ADMIN","QA_INSPECTOR","PRODUCTION_SUPERVISOR","EMPLOYEE_REPORTER","PRODUCTION_STAFF","AUDITOR"].includes(roleId)
      && !hasPermission(roleId, "orders:read")) return NextResponse.json({ error: "Search unavailable for this role." }, { status: 403 });
  const q = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 100);
  const rows = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async c => {
    const result = await c.query(`SELECT DISTINCT po.order_number, p.sku, p.name AS product_name, p.id AS product_id
      FROM production_order_items i
      JOIN production_orders po ON po.id=i.order_id AND po.tenant_id=i.tenant_id
      JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
      WHERE i.tenant_id=$1 AND ($2='' OR po.order_number ILIKE $3 OR to_jsonb(po)->>'sales_order_number' ILIKE $3 OR p.sku ILIKE $3 OR p.name ILIKE $3)
      ORDER BY po.order_number, p.sku LIMIT 50`, [tenantId,q,`%${q}%`]);
    return result.rows;
  });
  return NextResponse.json({ options: rows }, { headers: { "Cache-Control": "private, no-store" } });
}
