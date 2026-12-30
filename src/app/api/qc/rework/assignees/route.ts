import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
export async function GET(req:NextRequest) {
  const token=req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const s=token?await getSession(token):null;
  if (!s?.user.tenantId) return NextResponse.json({error:"Unauthorized"},{status:401});
  if (!hasPermission(s.user.roleId,"rework:manage")) return NextResponse.json({error:"Forbidden"},{status:403});
  const {tenantId,userId}=s.user;
  const people=await withTenantContext({tenantId,userId,isSuperAdmin:s.user.isSuperAdmin},async c=>
    (await c.query(`SELECT u.id,u.full_name FROM tenant_memberships m JOIN users u ON u.id=m.user_id
      WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active'
      AND m.role_id IN ('PRODUCTION_SUPERVISOR','PRODUCTION_STAFF','QA_MANAGER','COMPANY_ADMIN') ORDER BY u.full_name`,[tenantId])).rows);
  return NextResponse.json({people});
}
