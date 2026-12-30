import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';

async function actor(req:NextRequest) {
  const token=req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const s=token?await getSession(token):null;
  return s?.user.tenantId && ['QA_MANAGER','COMPANY_ADMIN'].includes(s.user.roleId)?s.user:null;
}
export async function GET(req:NextRequest) {
  const u=await actor(req); if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
  const rows=await withTenantContext({tenantId:u.tenantId,userId:u.userId},c=>c.query(
    `SELECT x.*,p.sku,f.name floor,d.name department FROM qc_defect_patterns x
     LEFT JOIN products p ON p.id=x.product_id AND p.tenant_id=x.tenant_id
     LEFT JOIN factory_floors f ON f.id=x.floor_id AND f.tenant_id=x.tenant_id
     LEFT JOIN factory_departments d ON d.id=x.department_id AND d.tenant_id=x.tenant_id
     WHERE x.tenant_id=$1 ORDER BY x.last_seen_at DESC LIMIT 300`,[u.tenantId]));
  return NextResponse.json({patterns:rows.rows},{headers:{'Cache-Control':'private, no-store'}});
}
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('scan')}),
  z.object({action:z.literal('review'),id:z.string().uuid(),status:z.enum(['confirmed','dismissed','merged']),
    note:z.string().trim().min(3).max(1000),target:z.string().uuid().optional()})
]);
export async function POST(req:NextRequest) {
  const u=await actor(req); if(!u?.tenantId)return NextResponse.json({error:'Forbidden'},{status:403});
  const p=input.safeParse(await req.json().catch(()=>null));
  if(!p.success)return NextResponse.json({error:'Invalid request'},{status:400});
  const b=p.data;
  try {
    const result=await withTenantContext({tenantId:u.tenantId,userId:u.userId},async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[u.tenantId+':patterns']);
      if(b.action==='scan') {
        const groups=await c.query(`SELECT i.product_id,i.floor_id,i.department_id,d.defect_code,count(*)::int n,max(d.created_at) seen
          FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id
          WHERE d.tenant_id=$1 AND i.submitted_at IS NOT NULL AND d.created_at>=now()-interval '90 days'
          GROUP BY i.product_id,i.floor_id,i.department_id,d.defect_code
          HAVING count(*)>=coalesce((SELECT threshold FROM quality_recurrence_settings WHERE tenant_id=$1),3)`,[u.tenantId]);
        for(const g of groups.rows) {
          const args=[u.tenantId,g.product_id,g.defect_code,g.floor_id,g.department_id,g.n,g.seen];
          const existing=await c.query(`UPDATE qc_defect_patterns SET occurrence_count=$6,last_seen_at=$7
            WHERE tenant_id=$1 AND product_id IS NOT DISTINCT FROM $2::uuid AND defect_code=$3
            AND floor_id IS NOT DISTINCT FROM $4::uuid AND department_id IS NOT DISTINCT FROM $5::uuid RETURNING id`,args);
          if(!existing.rowCount) await c.query(`INSERT INTO qc_defect_patterns
            (tenant_id,product_id,defect_code,floor_id,department_id,occurrence_count,last_seen_at)
            VALUES($1,$2,$3,$4,$5,$6,$7)`,args);
        }
        return {count:groups.rowCount};
      }
      const row=(await c.query('SELECT * FROM qc_defect_patterns WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[u.tenantId,b.id])).rows[0];
      if(!row||row.status!=='candidate')throw new Error('Pattern is unavailable for review.');
      if(b.status==='merged') {
        if(!b.target||b.target===b.id)throw new Error('Select another confirmed pattern.');
        const target=(await c.query("SELECT * FROM qc_defect_patterns WHERE tenant_id=$1 AND id=$2 AND status='confirmed' FOR UPDATE",[u.tenantId,b.target])).rows[0];
        if(!target||target.product_id!==row.product_id)throw new Error('Merge target must be confirmed and for the same product.');
      }
      await c.query(`UPDATE qc_defect_patterns SET status=$3,merged_into=$4,review_note=$5,reviewed_by=$6,reviewed_at=now()
        WHERE tenant_id=$1 AND id=$2`,[u.tenantId,b.id,b.status,b.status==='merged'?b.target:null,b.note,u.userId]);
      return {success:true};
    });
    return NextResponse.json(result);
  } catch(e) {return NextResponse.json({error:e instanceof Error?e.message:'Pattern review failed'},{status:400});}
}
