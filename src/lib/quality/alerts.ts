import type { PoolClient } from 'pg';

export async function scanQualityAlerts(c:PoolClient, tenantId:string) {
  // Resolved work is waiting for verification, so only unfinished cases and actions can be overdue.
  const overdue=await c.query(`
    INSERT INTO quality_notifications(tenant_id,user_id,case_id,kind,message,dedupe_key)
    SELECT $1,m.user_id,q.id,'capa_overdue','Overdue '||CASE q.kind WHEN 'capa' THEN 'CAPA: ' ELSE 'complaint: ' END||q.title,
      'capa-overdue:'||q.id::text||':'||q.due_date::text
    FROM quality_cases q JOIN tenant_memberships m ON m.tenant_id=q.tenant_id AND m.status='active'
      AND (m.role_id IN ('QA_MANAGER','COMPANY_ADMIN') OR m.user_id=q.owner_id)
    WHERE q.tenant_id=$1 AND q.status NOT IN ('resolved','closed') AND q.due_date<current_date
    UNION ALL
    SELECT $1,m.user_id,q.id,'capa_overdue','Overdue action: '||left(a.description,150),'action-overdue:'||a.id::text||':'||a.due_date::text
    FROM quality_case_actions a JOIN quality_cases q ON q.id=a.case_id AND q.tenant_id=a.tenant_id
    JOIN tenant_memberships m ON m.tenant_id=a.tenant_id AND m.status='active' AND (m.role_id='QA_MANAGER' OR m.user_id=a.owner_id)
    WHERE a.tenant_id=$1 AND a.completed_at IS NULL AND q.status IN ('open','assigned') AND a.due_date<current_date
    ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,[tenantId]);
  const recurrence=await c.query(`
    WITH patterns AS (
      SELECT p.id product_id,p.sku,d.defect_code,count(*) n
      FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id
      JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
      WHERE d.tenant_id=$1 AND i.submitted_at IS NOT NULL AND d.created_at>=now()-interval '90 days'
      GROUP BY p.id,p.sku,d.defect_code
      HAVING count(*)>=coalesce((SELECT threshold FROM quality_recurrence_settings WHERE tenant_id=$1),3)
    )
    INSERT INTO quality_notifications(tenant_id,user_id,kind,message,dedupe_key)
    SELECT $1,m.user_id,'defect_recurrence','Recurring defect: '||p.sku||' / '||p.defect_code||' ('||p.n||')',
      'recurrence:'||p.product_id::text||':'||p.defect_code||':'||date_trunc('week',now())::date::text
    FROM patterns p CROSS JOIN tenant_memberships m
    WHERE m.tenant_id=$1 AND m.status='active' AND m.role_id IN ('QA_MANAGER','COMPANY_ADMIN')
    ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,[tenantId]);
  await c.query(`INSERT INTO quality_notifications(tenant_id,user_id,kind,message,dedupe_key)
    SELECT DISTINCT $1::uuid,m.user_id,'rework_overdue','Overdue repair '||r.rework_number||': '||left(r.defect_description,150),'rework:'||r.id::text||':overdue:'||r.target_completion_date::date::text
    FROM rework_orders r JOIN production_orders o ON o.id=r.order_id AND o.tenant_id=r.tenant_id JOIN tenant_memberships m ON m.tenant_id=r.tenant_id AND m.status='active' AND (m.role_id='QA_MANAGER' OR m.user_id=r.assigned_to_user_id)
    WHERE r.tenant_id=$1 AND r.rework_status IN ('open','assigned','in_progress','reinspection_failed') AND r.target_completion_date<current_date AND o.status NOT IN ('completed','cancelled','on_hold')
    ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,[tenantId]);
  // ISO 9001 work: reading, audit findings, review actions and supplier answers that are past their date.
  if ((await c.query("SELECT to_regclass('public.customer_feedback') IS NOT NULL ok")).rows[0].ok) await c.query(`
    INSERT INTO quality_notifications(tenant_id,user_id,kind,message,dedupe_key)
    SELECT $1,x.person,'iso_overdue',left(x.message,300),'iso:'||x.tab||':'||x.id::text||':'||x.due_date::text FROM (
      SELECT t.user_id person,'Overdue: read '||d.code||' '||d.title message,'training' tab,t.id,t.due_date FROM training_assignments t JOIN controlled_documents d ON d.id=t.document_id WHERE t.tenant_id=$1 AND t.completed_at IS NULL
      UNION ALL SELECT action_owner_id,'Overdue audit finding: '||description,'audits',id,due_date FROM audit_findings WHERE tenant_id=$1 AND closed_at IS NULL
      UNION ALL SELECT owner_id,'Overdue review action: '||description,'reviews',id,due_date FROM management_review_actions WHERE tenant_id=$1 AND completed_at IS NULL
      UNION ALL SELECT owner_id,'Supplier answer is overdue: '||issue,'suppliers',id,due_date FROM supplier_scars WHERE tenant_id=$1 AND status<>'closed') x
    JOIN tenant_memberships m ON m.tenant_id=$1 AND m.user_id=x.person AND m.status='active' WHERE x.due_date<current_date
    ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,[tenantId]);
  return {overdue:overdue.rowCount??0,recurrence:recurrence.rowCount??0};
}
