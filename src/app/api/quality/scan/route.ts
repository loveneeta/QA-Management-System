import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { scanQualityAlerts } from '@/lib/quality/alerts';

export async function POST(req:NextRequest) {
  const token=req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const s=token?await getSession(token):null;
  if(!s?.user.tenantId) return NextResponse.json({error:'Unauthorized'},{status:401});
  if(!['QA_MANAGER','COMPANY_ADMIN'].includes(s.user.roleId)) return NextResponse.json({error:'Forbidden'},{status:403});
  const counts=await withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId,isSuperAdmin:s.user.isSuperAdmin},
    c=>scanQualityAlerts(c,s.user.tenantId!));
  return NextResponse.json({success:true,...counts});
}
