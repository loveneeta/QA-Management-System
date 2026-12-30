import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { tenantAggregate, invalidateTenantAggregate } from '@/lib/quality/cache';
import { withStandardDefects } from '@/lib/quality/defect-catalog';
import { finished, quantities, resultDate } from '@/lib/reports/metrics';
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from '@/lib/auth/esignature';
const uuid=z.string().uuid();
const create=z.object({action:z.literal('create'),kind:z.enum(['complaint','capa']),title:z.string().trim().min(3).max(200),description:z.string().trim().min(3).max(5000),sku:z.string().trim().max(100).optional(),order:z.string().trim().max(100).optional(),defectId:uuid.optional(),parentId:uuid.optional()});
const update=z.object({action:z.literal('update'),id:uuid,status:z.enum(['assigned','resolved','closed','open']),ownerId:uuid.optional(),departmentId:uuid.optional(),dueDate:z.string().date().optional(),rootCause:z.string().trim().min(3).max(5000).optional(),suspectedRootCause:z.string().trim().min(3).max(5000).optional(),confirmedRootCause:z.string().trim().min(3).max(5000).optional(),correctiveAction:z.string().trim().min(3).max(5000).optional(),preventiveAction:z.string().trim().min(3).max(5000).optional(),effectiveness:z.string().trim().min(3).max(5000).optional(),password:z.string().max(200).optional()});
const edit=z.object({action:z.literal('editCase'),id:uuid,title:z.string().trim().min(3).max(200),description:z.string().trim().min(3).max(5000),dueDate:z.string().date().nullable().optional()});
const editAction=z.object({action:z.literal('editAction'),id:uuid,description:z.string().trim().min(3).max(2000),ownerId:uuid,dueDate:z.string().date()});
const input=z.discriminatedUnion('action',[create,update,edit,editAction,z.object({action:z.literal('addAction'),id:uuid,description:z.string().trim().min(3).max(2000),ownerId:uuid,dueDate:z.string().date()}),z.object({action:z.literal('completeAction'),id:uuid,note:z.string().trim().min(3).max(2000)}),z.object({action:z.literal('taxonomy'),code:z.string().trim().min(1).max(50),label:z.string().trim().min(1).max(100),category:z.string().trim().min(1).max(100),active:z.boolean()}),z.object({action:z.literal('threshold'),threshold:z.number().int().min(2).max(1000)})]);
class Invalid extends Error {}
async function identity(req:NextRequest){const token=req.cookies.get(SESSION_COOKIE_NAME)?.value; if(!token)return {status:401 as const}; const s=await getSession(token); const tenantId=s?.user.tenantId; if(!s)return {status:401 as const}; if(!tenantId)return {status:403 as const}; const u=s.user; return {status:200 as const,tenantId,userId:u.userId,roleId:u.roleId,manager:['QA_MANAGER','COMPANY_ADMIN'].includes(u.roleId),reporter:['QA_MANAGER','COMPANY_ADMIN','EMPLOYEE_REPORTER','PRODUCTION_STAFF','QA_INSPECTOR','PRODUCTION_SUPERVISOR'].includes(u.roleId),auditor:u.roleId==='AUDITOR'};}
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
const escapeLike=(v:string)=>v.replace(/[\\%_]/g,'\\$&');
export async function GET(req:NextRequest){
 const u=await identity(req); if(u.status!==200)return reply({error:u.status===401?'Unauthorized':'Active company context required'},u.status); if(!u.reporter&&!u.auditor)return reply({error:'Forbidden'},403);
 const p=req.nextUrl.searchParams; const page=Math.max(1,Math.min(10000,Number(p.get('page'))||1)); const kind=p.get('kind')==='capa'?'capa':'complaint'; const all=u.manager||u.auditor;
 if(p.get('view')==='actions')try{
  const board=await withTenantContext(u,c=>c.query(`SELECT * FROM (
    SELECT a.id,a.case_id,a.description,a.due_date::text,a.completed_at,a.completion_note,a.owner_id,q.title,w.full_name owner_name,
      CASE WHEN a.completed_at IS NOT NULL THEN 'done' WHEN a.due_date<current_date THEN 'overdue' ELSE 'todo' END state,
      (a.completed_at IS NULL AND q.status IN ('open','assigned') AND ($2::boolean OR a.owner_id=$4)) can_complete,
      count(*) OVER (PARTITION BY a.completed_at IS NOT NULL,a.completed_at IS NULL AND a.due_date<current_date)::int state_total,
      row_number() OVER (PARTITION BY a.completed_at IS NOT NULL,a.completed_at IS NULL AND a.due_date<current_date
        ORDER BY a.completed_at DESC,a.due_date,a.id)::int position
    FROM quality_case_actions a JOIN quality_cases q ON q.id=a.case_id AND q.tenant_id=a.tenant_id LEFT JOIN users w ON w.id=a.owner_id
    WHERE a.tenant_id=$1 AND q.kind='capa' AND ($3::boolean OR a.owner_id=$4 OR q.owner_id=$4)
      AND (a.description ILIKE $5 ESCAPE '\\' OR q.title ILIKE $5 ESCAPE '\\' OR w.full_name ILIKE $5 ESCAPE '\\')
  ) ranked WHERE position<=50 ORDER BY state,position`,[u.tenantId,u.manager,all,u.userId,`%${escapeLike((p.get('search')||'').slice(0,100))}%`]));
  return reply({actions:board.rows});
 }catch(e){console.error('quality actions GET',e);return reply({error:'Quality data unavailable'},500);}
 try{return reply(await withTenantContext(u,async c=>{
 const cases=await c.query(`SELECT q.*,q.due_date::text due_date,p.sku,o.order_number,d.name department FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id LEFT JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id LEFT JOIN factory_departments d ON d.id=q.department_id AND d.tenant_id=q.tenant_id WHERE q.tenant_id=$1 AND q.kind=$2 AND ($3::boolean OR (q.reporter_id=$4 OR q.owner_id=$4 OR EXISTS(SELECT 1 FROM quality_case_actions a WHERE a.tenant_id=q.tenant_id AND a.case_id=q.id AND a.owner_id=$4))) AND ($3::boolean OR q.kind='complaint' OR q.owner_id=$4 OR EXISTS(SELECT 1 FROM quality_case_actions a WHERE a.tenant_id=q.tenant_id AND a.case_id=q.id AND a.owner_id=$4)) AND (q.title ILIKE $5 ESCAPE '\\' OR q.id::text ILIKE $5 ESCAPE '\\') ORDER BY q.created_at DESC,q.id LIMIT 26 OFFSET $6`,[u.tenantId,kind,all,u.userId,`%${escapeLike((p.get('search')||'').slice(0,100))}%`,(Math.floor(page)-1)*25]);
 const result:Record<string,unknown>={cases:cases.rows.slice(0,25),hasMore:cases.rows.length>25,manager:u.manager,reporter:u.reporter,role:u.roleId};
 const ids=cases.rows.slice(0,25).map(r=>r.id);
 result.userId=u.userId;
 result.evidence=(await c.query('SELECT id,case_id,category,server_received_at FROM quality_case_evidence WHERE tenant_id=$1 AND case_id=ANY($2::uuid[]) ORDER BY server_received_at DESC',[u.tenantId,ids])).rows;
 result.actions=(await c.query(`SELECT a.*,a.due_date::text due_date FROM quality_case_actions a WHERE a.tenant_id=$1 AND a.case_id=ANY($2::uuid[]) ORDER BY a.created_at`,[u.tenantId,ids])).rows;
 if(all){result.events=(await c.query(`SELECT id,case_id,actor_id,action,created_at,details::text AS details FROM quality_case_events WHERE tenant_id=$1 AND case_id=ANY($2::uuid[]) ORDER BY created_at DESC LIMIT 500`,[u.tenantId,ids])).rows;
 result.taxonomy=withStandardDefects((await c.query('SELECT * FROM quality_defect_taxonomy WHERE tenant_id=$1 ORDER BY code',[u.tenantId])).rows);
 result.overdue=(await c.query(`SELECT id,title,kind,due_date::text FROM quality_cases WHERE tenant_id=$1 AND status NOT IN ('resolved','closed') AND due_date<current_date ORDER BY due_date LIMIT 100`,[u.tenantId])).rows;
 result.trends=await tenantAggregate(u.tenantId,'trends',async()=>(await c.query(`SELECT week,inspections_count inspections,inspected_qty inspected,rejected_qty rejected,rework_qty rework FROM (
   SELECT date_trunc('week',${resultDate('i')})::date::text week,${quantities('i')} FROM qc_inspections i
   WHERE i.tenant_id=$1 AND ${finished('i')} AND ${resultDate('i')}>=now()-interval '90 days' GROUP BY 1) t ORDER BY week`,[u.tenantId])).rows);
 result.complaintTrends=await tenantAggregate(u.tenantId,'complaintTrends',async()=>(await c.query(`SELECT date_trunc('week',created_at)::date::text week,kind,count(*)::int total FROM quality_cases WHERE tenant_id=$1 AND created_at>=now()-interval '90 days' GROUP BY 1,2 ORDER BY 1`,[u.tenantId])).rows);
 result.postClosure=(await c.query(`SELECT q.id,q.title,p.sku,original.defect_code,count(d.id)::int recurrences FROM quality_cases q JOIN qc_defects original ON original.id=q.defect_id AND original.tenant_id=q.tenant_id JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id JOIN qc_inspections i ON i.product_id=q.product_id AND i.tenant_id=q.tenant_id AND coalesce(i.submitted_at,i.approved_at,i.created_at)>coalesce(q.closed_at,q.updated_at) AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed') JOIN qc_defects d ON d.inspection_id=i.id AND d.tenant_id=i.tenant_id AND d.defect_code=original.defect_code WHERE q.tenant_id=$1 AND q.kind='capa' AND q.status='closed' GROUP BY q.id,p.sku,original.defect_code ORDER BY recurrences DESC LIMIT 100`,[u.tenantId])).rows;
 const settings=await c.query('SELECT threshold FROM quality_recurrence_settings WHERE tenant_id=$1',[u.tenantId]); const threshold=settings.rows[0]?.threshold??3; result.threshold=threshold;
 result.recurring=(await c.query(`SELECT p.sku,d.defect_code,count(*)::int occurrences,(array_agg(d.id ORDER BY d.created_at DESC))[1] defect_id FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id WHERE d.tenant_id=$1 AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed') AND d.created_at>=now()-interval '90 days' GROUP BY p.sku,d.defect_code HAVING count(*) >= $2 ORDER BY occurrences DESC LIMIT 100`,[u.tenantId,threshold])).rows;
 result.defectGroups=(await c.query(`SELECT p.sku,coalesce(t.category,d.defect_category) category,
   count(*)::int occurrences,count(DISTINCT d.defect_code)::int types,
   string_agg(DISTINCT d.defect_code,', ' ORDER BY d.defect_code) codes
   FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id
   JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
   LEFT JOIN quality_defect_taxonomy t ON t.tenant_id=d.tenant_id AND t.code=d.defect_code
   WHERE d.tenant_id=$1 AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed') AND d.created_at>=now()-interval '90 days'
   GROUP BY p.sku,coalesce(t.category,d.defect_category) HAVING count(DISTINCT d.defect_code)>1
   ORDER BY occurrences DESC LIMIT 100`,[u.tenantId])).rows;
 result.analytics=await tenantAggregate(u.tenantId,'analytics',async()=>(await c.query(`SELECT floor,department,inspections_count inspections,inspected_qty inspected,rejected_qty rejected,rework_qty rework FROM (
   SELECT coalesce(f.name,'No floor recorded') floor,coalesce(d.name,'No department recorded') department,${quantities('i')} FROM qc_inspections i
   LEFT JOIN factory_floors f ON f.id=i.floor_id AND f.tenant_id=i.tenant_id LEFT JOIN factory_departments d ON d.id=i.department_id AND d.tenant_id=i.tenant_id
   WHERE i.tenant_id=$1 AND ${finished('i')} AND ${resultDate('i')}>=now()-interval '90 days' GROUP BY f.name,d.name) t ORDER BY inspections DESC LIMIT 100`,[u.tenantId])).rows);
 result.complaintSummary=(await c.query(`SELECT kind,status,count(*)::int total FROM quality_cases WHERE tenant_id=$1 GROUP BY kind,status`,[u.tenantId])).rows;
 result.productRates=await tenantAggregate(u.tenantId,'productRates',async()=>(await c.query(`WITH inspected AS (
   SELECT product_id,count(*)::int inspections,coalesce(sum(inspected_quantity) FILTER (WHERE NOT coalesce(is_reinspection,false)),0)::int pieces FROM qc_inspections
   WHERE tenant_id=$1 AND status IN ('submitted','under_review','approved','rework_required','rejected','completed')
     AND coalesce(submitted_at,approved_at,created_at)>=now()-interval '90 days' GROUP BY product_id
 ), defects AS (
   SELECT i.product_id,count(d.id)::int defects FROM qc_inspections i JOIN qc_defects d
   ON d.inspection_id=i.id AND d.tenant_id=i.tenant_id
   WHERE i.tenant_id=$1 AND i.status IN ('submitted','under_review','approved','rework_required','rejected','completed')
     AND coalesce(i.submitted_at,i.approved_at,i.created_at)>=now()-interval '90 days' GROUP BY i.product_id
 ), complaints AS (
   SELECT product_id,count(*)::int complaints FROM quality_cases WHERE tenant_id=$1 AND kind='complaint'
   AND created_at>=now()-interval '90 days' GROUP BY product_id
 ) SELECT p.sku,coalesce(i.inspections,0) inspections,coalesce(i.pieces,0) pieces,
   coalesce(d.defects,0) defects,coalesce(q.complaints,0) complaints
 FROM products p LEFT JOIN inspected i ON i.product_id=p.id LEFT JOIN defects d ON d.product_id=p.id
 LEFT JOIN complaints q ON q.product_id=p.id WHERE p.tenant_id=$1 AND (i.product_id IS NOT NULL OR q.product_id IS NOT NULL)
 ORDER BY coalesce(q.complaints,0) DESC,p.sku LIMIT 500`,[u.tenantId])).rows);
 result.departments=(await c.query('SELECT id,name FROM factory_departments WHERE tenant_id=$1 ORDER BY name LIMIT 500',[u.tenantId])).rows;
 result.owners=(await c.query(`SELECT u.id,u.full_name FROM users u JOIN tenant_memberships m ON m.user_id=u.id WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' ORDER BY u.full_name LIMIT 500`,[u.tenantId])).rows;
 } return result;}));}catch(e){console.error('quality GET',e);return reply({error:'Quality data unavailable'},500);}
}
export async function POST(req:NextRequest){
 const u=await identity(req);if(u.status!==200)return reply({error:u.status===401?'Unauthorized':'Active company context required'},u.status);if(!u.reporter)return reply({error:'Forbidden'},403);
 const parsed=input.safeParse(await req.json().catch(()=>null));if(!parsed.success)return reply({error:'Invalid input'},400);
 // The password must never reach the event history, which stores the submitted fields.
 const {password,...b}=parsed.data as typeof parsed.data&{password?:string};
 if(b.action==='create'&&b.kind==='complaint')return reply({error:'Use the complaint portal with required defect type and photographs.'},409);
 if(!u.manager&&b.action!=='completeAction')return reply({error:'Forbidden'},403);
 try{const signature=b.action==='update'&&b.status==='closed'?await confirmSigner(req,u,password):null;
 return reply(await withTenantContext(u,async c=>{
 const t=u.tenantId;
 if(b.action==='threshold'){await c.query('INSERT INTO quality_recurrence_settings(tenant_id,threshold) VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET threshold=excluded.threshold',[t,b.threshold]);return {success:true};}
 if(b.action==='taxonomy'){await c.query(`INSERT INTO quality_defect_taxonomy(tenant_id,code,label,category,active) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,code) DO UPDATE SET label=excluded.label,category=excluded.category,active=excluded.active`,[t,b.code,b.label,b.category,b.active]);return {success:true};}
 if(b.action==='editCase'||b.action==='editAction'){
 const q=(await c.query(b.action==='editCase'?"SELECT q.*,q.due_date::text due FROM quality_cases q WHERE q.tenant_id=$1 AND q.id=$2 FOR UPDATE":"SELECT q.*,a.id action_id,a.completed_at done,a.description old_text FROM quality_case_actions a JOIN quality_cases q ON q.id=a.case_id AND q.tenant_id=a.tenant_id WHERE a.tenant_id=$1 AND a.id=$2 FOR UPDATE OF a",[t,b.id])).rows[0];
 if(!q||q.kind!=='capa'||q.status==='closed')throw new Invalid('Only an open CAPA can be changed.');
 if(b.action==='editCase')await c.query('UPDATE quality_cases SET title=$3,description=$4,due_date=CASE WHEN $6::boolean THEN $5::date ELSE due_date END,updated_at=now() WHERE tenant_id=$1 AND id=$2',[t,b.id,b.title,b.description,b.dueDate??null,b.dueDate!==undefined]);
 else{if(q.done)throw new Invalid('This action is already complete.');if(!(await c.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'",[t,b.ownerId])).rowCount)throw new Invalid('Invalid owner');
 await c.query('UPDATE quality_case_actions SET description=$3,owner_id=$4,due_date=$5 WHERE tenant_id=$1 AND id=$2',[t,b.id,b.description,b.ownerId,b.dueDate]);}
 await c.query('INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',[t,q.id,u.userId,b.action,JSON.stringify({...b,before:b.action==='editCase'?{title:q.title,description:q.description,dueDate:q.due}:q.old_text})]);return {success:true};}
 if(b.action==='addAction'||b.action==='completeAction'){
 const caseId=b.action==='addAction'?b.id:(await c.query('SELECT case_id FROM quality_case_actions WHERE tenant_id=$1 AND id=$2',[t,b.id])).rows[0]?.case_id;
 const q=(await c.query('SELECT * FROM quality_cases WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[t,caseId??null])).rows[0];
 if(!q||q.kind!=='capa'||!['open','assigned'].includes(q.status))throw new Invalid('Active CAPA required');
 if(b.action==='addAction'){
 if(!(await c.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'",[t,b.ownerId])).rowCount)throw new Invalid('Invalid owner');
 await c.query('INSERT INTO quality_case_actions(tenant_id,case_id,description,owner_id,due_date) VALUES($1,$2,$3,$4,$5)',[t,q.id,b.description,b.ownerId,b.dueDate]);
 }else{const a=await c.query('UPDATE quality_case_actions SET completed_at=now(),completion_note=$3 WHERE tenant_id=$1 AND id=$2 AND completed_at IS NULL AND ($4::boolean OR owner_id=$5) RETURNING id',[t,b.id,b.note,u.manager,u.userId]);if(!a.rowCount)throw new Invalid('Action unavailable');}
 await c.query('INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',[t,q.id,u.userId,b.action,JSON.stringify(b)]);return {success:true};}
 let row;
 if(b.action==='create'){
 const lookup=async(sql:string,value:string|undefined)=>{if(!value)return null;const r=await c.query(sql,[t,value]);if(!r.rowCount)throw new Invalid('Reference not found');return r.rows[0].id;};
 let product=await lookup('SELECT id FROM products WHERE tenant_id=$1 AND sku=$2',b.sku);const order=await lookup('SELECT id FROM production_orders WHERE tenant_id=$1 AND order_number=$2',b.order);
 if(b.defectId){const d=await c.query('SELECT i.product_id FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id WHERE d.tenant_id=$1 AND d.id=$2',[t,b.defectId]);if(!d.rowCount||product&&product!==d.rows[0].product_id)throw new Invalid('Invalid defect');product=d.rows[0].product_id;}
 await lookup('SELECT id FROM quality_cases WHERE tenant_id=$1 AND id=$2',b.parentId);
 row=(await c.query(`INSERT INTO quality_cases(tenant_id,kind,title,description,product_id,order_id,reporter_id,defect_id,parent_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[t,b.kind,b.title,b.description,product,order,u.userId,b.defectId??null,b.parentId??null])).rows[0];
 }else{
 const old=(await c.query('SELECT * FROM quality_cases WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[t,b.id])).rows[0];if(!old)throw new Invalid('Case not found');if(old.kind!=='capa')throw new Invalid('Move complaints through the complaint workflow.');
 const allowed:Record<string,string[]>={open:['assigned'],assigned:['resolved'],resolved:['closed','assigned'],closed:['open']};if(!allowed[old.status]?.includes(b.status))throw new Invalid('Invalid status transition');
 if(b.status==='assigned'&&(!b.ownerId||!b.departmentId||!b.dueDate))throw new Invalid('Owner, department and due date required');
 if(b.ownerId&&!(await c.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'",[t,b.ownerId])).rowCount)throw new Invalid('Invalid owner');
 if(b.departmentId&&!(await c.query('SELECT 1 FROM factory_departments WHERE tenant_id=$1 AND id=$2',[t,b.departmentId])).rowCount)throw new Invalid('Invalid department');
 if(['resolved','closed'].includes(b.status)&&(await c.query('SELECT 1 FROM quality_case_actions WHERE tenant_id=$1 AND case_id=$2 AND completed_at IS NULL LIMIT 1',[t,b.id])).rowCount)throw new Invalid('Complete all action items first');
 if(b.status==='resolved'&&(!b.correctiveAction||(old.kind==='capa'&&(!(b.confirmedRootCause||old.confirmed_root_cause||b.rootCause)||!b.preventiveAction))))throw new Invalid('Resolution details required');
 if(b.status==='closed'&&(!b.effectiveness||old.owner_id===u.userId))throw new Invalid('Independent effectiveness verification required');
 row=(await c.query(`UPDATE quality_cases SET status=$3,owner_id=coalesce($4,owner_id),department_id=coalesce($5,department_id),due_date=coalesce($6,due_date),root_cause=coalesce($7,root_cause),corrective_action=coalesce($8,corrective_action),preventive_action=coalesce($9,preventive_action),effectiveness=CASE WHEN $3='open' THEN NULL ELSE coalesce($10,effectiveness) END,suspected_root_cause=coalesce($11,suspected_root_cause),confirmed_root_cause=coalesce($12,confirmed_root_cause),closed_at=CASE WHEN $3='closed' THEN now() WHEN $3='open' THEN NULL ELSE closed_at END,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,[t,b.id,b.status,b.ownerId??null,b.departmentId??null,b.dueDate??null,b.rootCause??null,b.correctiveAction??null,b.preventiveAction??null,b.effectiveness??null,b.suspectedRootCause??null,b.confirmedRootCause??b.rootCause??null])).rows[0];
 }
 await c.query('INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',[t,row.id,u.userId,b.action,JSON.stringify({...b,...(signature?{signedBy:signature.signerName}:{})})]);
 if(signature)await recordSignature(c,t,signature,{entityType:'quality_case',entityId:String(row.id),meaning:`Verified effectiveness and closed the ${row.kind==='capa'?'CAPA':'complaint'}`,reason:b.action==='update'?b.effectiveness:null});
 invalidateTenantAggregate(t,['complaintTrends','productRates']);return {case:row};}));}catch(e){if(e instanceof SignatureError)return reply(signatureErrorBody(e),e.status);if(e instanceof Invalid)return reply({error:e.message},400);console.error('quality POST',e);return reply({error:'Unable to save quality case'},500);}
}
