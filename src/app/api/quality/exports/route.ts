import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { runReportJobs } from '@/lib/quality/report-jobs';
async function actor(req:NextRequest) {
 const t=req.cookies.get(SESSION_COOKIE_NAME)?.value;const s=t?await getSession(t):null;
 return s?.user.tenantId&&['QA_MANAGER','COMPANY_ADMIN'].includes(s.user.roleId)?s.user:null;
}
export async function GET(req:NextRequest){
 const u=await actor(req);if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
 const id=req.nextUrl.searchParams.get('id');
 if(id&&!/^[0-9a-f-]{36}$/i.test(id))return NextResponse.json({error:'Invalid job ID'},{status:400});
 return withTenantContext({tenantId:u.tenantId,userId:u.userId},async c=>{
   if(id){
     const job=(await c.query("SELECT csv_content FROM quality_report_jobs WHERE tenant_id=$1 AND id::text=$2 AND status='completed'",[u.tenantId,id])).rows[0];
     if(!job)return NextResponse.json({error:'Report not ready'},{status:404});
     return new NextResponse(job.csv_content,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="quality-report.csv"','Cache-Control':'private, no-store'}});
   }
   const r=await c.query('SELECT id,status,created_at,completed_at,error_text FROM quality_report_jobs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 30',[u.tenantId]);
   return NextResponse.json({jobs:r.rows},{headers:{'Cache-Control':'private, no-store'}});
 });
}
export async function POST(req:NextRequest){
 const u=await actor(req);if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
 const job=await withTenantContext({tenantId:u.tenantId,userId:u.userId},c=>c.query(
  'INSERT INTO quality_report_jobs(tenant_id,requested_by) VALUES($1,$2) RETURNING id',[u.tenantId,u.userId]));
 // Prepared straight away. If this fails the scheduled job picks it up later.
 await runReportJobs(u.tenantId).catch(e=>console.error('report job',e));
 return NextResponse.json({id:job.rows[0].id},{status:202});
}
