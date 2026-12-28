import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";

export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "orders:manage"))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const assignees = await withTenantContext({tenantId:session.user.tenantId,userId:session.user.userId,
    isSuperAdmin:session.user.isSuperAdmin}, async client => (await client.query(
    `SELECT u.id,u.full_name,tm.role_id FROM tenant_memberships tm JOIN users u ON u.id=tm.user_id
     WHERE tm.tenant_id=$1 AND tm.status='active' AND u.status='active' ORDER BY u.full_name`,
    [session.user.tenantId])).rows);
  return NextResponse.json({ assignees }, { headers: { "Cache-Control": "private, no-store" } });
}
