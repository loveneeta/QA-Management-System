import { adminPool, withTenantContext } from '@/db';
export function csvCell(value:unknown) {
 let s=String(value??'');if(/^\s*[=+@-]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export async function runReportJobs() {
 const tenants=(await adminPool.query("SELECT DISTINCT tenant_id FROM quality_report_jobs WHERE status='queued'")).rows;
 let done=0;
 for(const t of tenants)for(let n=0;n<10;n++) {
  const processed=await withTenantContext({tenantId:t.tenant_id},async c=>{
   const job=(await c.query("SELECT id FROM quality_report_jobs WHERE tenant_id=$1 AND status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",[t.tenant_id])).rows[0];
   if(!job)return false;
   await c.query('SAVEPOINT report');
   try {
    const rows=(await c.query(`WITH i AS (
      SELECT product_id,count(*)::int inspections,sum(inspected_quantity)::int pieces,sum(rejected_quantity)::int rejected,
        sum(rework_quantity)::int rework FROM qc_inspections WHERE tenant_id=$1 AND coalesce(submitted_at,approved_at,created_at)>=now()-interval '90 days' AND status IN ('submitted','under_review','approved','rework_required','rejected','completed') GROUP BY product_id
    ), d AS (
      SELECT q.product_id,count(*)::int defects FROM qc_defects x JOIN qc_inspections q ON q.id=x.inspection_id AND q.tenant_id=x.tenant_id
      WHERE x.tenant_id=$1 AND coalesce(q.submitted_at,q.approved_at,q.created_at)>=now()-interval '90 days' AND q.status IN ('submitted','under_review','approved','rework_required','rejected','completed') GROUP BY q.product_id
    ), c AS (
      SELECT product_id,count(*)::int complaints FROM quality_cases WHERE tenant_id=$1 AND kind='complaint'
        AND created_at>=now()-interval '90 days' GROUP BY product_id
    ) SELECT p.sku,coalesce(i.inspections,0) inspections,coalesce(i.pieces,0) pieces,
      coalesce(i.rejected,0) rejected,coalesce(i.rework,0) rework,coalesce(d.defects,0) defects,coalesce(c.complaints,0) complaints
      FROM products p LEFT JOIN i ON i.product_id=p.id LEFT JOIN d ON d.product_id=p.id LEFT JOIN c ON c.product_id=p.id
      WHERE p.tenant_id=$1 AND (i.product_id IS NOT NULL OR c.product_id IS NOT NULL) ORDER BY p.sku`,[t.tenant_id])).rows;
    const keys=['sku','inspections','pieces','rejected','rework','defects','complaints'];
    const csv=[keys.map(csvCell).join(','),...rows.map(r=>keys.map(k=>csvCell(r[k])).join(','))].join('\r\n');
    await c.query("UPDATE quality_report_jobs SET status='completed',csv_content=$3,completed_at=now(),attempts=attempts+1 WHERE tenant_id=$1 AND id=$2",[t.tenant_id,job.id,csv]);
   }catch{
    await c.query('ROLLBACK TO SAVEPOINT report');
    await c.query("UPDATE quality_report_jobs SET attempts=attempts+1,status=CASE WHEN attempts>=2 THEN 'failed' ELSE 'queued' END,error_text='Report generation failed' WHERE tenant_id=$1 AND id=$2",[t.tenant_id,job.id]);
   }
   return true;
  });
  if(!processed)break;done++;
 }
 return done;
}
