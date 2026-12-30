import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { hasPermission } from '@/lib/auth/roles';
import { withTenantContext } from '@/db';
import { withStandardDefects } from '@/lib/quality/defect-catalog';

export async function GET(req:NextRequest) {
  const token=req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const s=token?await getSession(token):null;
  if(!s?.user.tenantId) return NextResponse.json({error:'Unauthorized'},{status:401});
  if(!s.user.isSuperAdmin && !hasPermission(s.user.roleId,'qc:read_all') && !hasPermission(s.user.roleId,'reports:view_all') &&
    !hasPermission(s.user.roleId,'qc:read_assigned')) return NextResponse.json({error:'Forbidden'},{status:403});
  const rows=await withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId,isSuperAdmin:s.user.isSuperAdmin},
    c=>c.query('SELECT code,label,category,active FROM quality_defect_taxonomy WHERE tenant_id=$1',[s.user.tenantId]));
  return NextResponse.json({types:withStandardDefects(rows.rows).filter(d=>d.active)},
    {headers:{'Cache-Control':'private, no-store'}});
}
