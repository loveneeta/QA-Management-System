import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
const schema=z.object({name:z.enum(['CLS','FCP','INP','LCP','TTFB']),value:z.number().finite().min(0).max(3600000),
 path:z.string().max(150).regex(/^\/[a-zA-Z0-9_/:.-]*$/)});
async function user(req:NextRequest) {
 const t=req.cookies.get(SESSION_COOKIE_NAME)?.value;return t?getSession(t):null;
}
export async function POST(req:NextRequest){
 const s=await user(req);if(!s?.user.tenantId)return new NextResponse(null,{status:401});
 const p=schema.safeParse(await req.json().catch(()=>null));if(!p.success)return new NextResponse(null,{status:400});
 await withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId},c=>c.query(
  'INSERT INTO workspace_vitals(tenant_id,metric_name,metric_value,route) VALUES($1,$2,$3,$4)',[s.user.tenantId,p.data.name,p.data.value,p.data.path]));
 return new NextResponse(null,{status:204});
}
export async function GET(req:NextRequest){
 const s=await user(req);if(!s?.user.tenantId||!['QA_MANAGER','COMPANY_ADMIN'].includes(s.user.roleId))
   return NextResponse.json({error:'Forbidden'},{status:403});
 const r=await withTenantContext({tenantId:s.user.tenantId,userId:s.user.userId},c=>c.query(
  `SELECT route,metric_name,count(*)::int samples,percentile_cont(0.75) WITHIN GROUP (ORDER BY metric_value) p75
   FROM workspace_vitals WHERE tenant_id=$1 AND created_at>=now()-interval '7 days' GROUP BY route,metric_name
   ORDER BY route,metric_name LIMIT 300`,[s.user.tenantId]));
 return NextResponse.json({metrics:r.rows},{headers:{'Cache-Control':'private, no-store'}});
}
