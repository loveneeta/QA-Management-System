import type { PoolClient } from 'pg';

export async function scanQualityAlerts(c:PoolClient, tenantId:string) {
  const overdue=await c.query(`
    INSERT INTO quality_notifications(tenant_id,user_id,case_id,kind,message,dedupe_key)
    SELECT $1, recipients.user_id,q.id,'capa_overdue','Overdue CAPA: '||q.title,
      'capa-overdue:'||q.id::text||':'||q.due_date::text
    FROM quality_cases q
    CROSS JOIN LATERAL (
      SELECT m.user_id FROM tenant_memberships m WHERE m.tenant_id=$1 AND m.status='active'
        AND (m.role_id IN ('QA_MANAGER','COMPANY_ADMIN') OR m.user_id=q.owner_id)
    ) recipients
    WHERE q.tenant_id=$1 AND q.kind='capa' AND q.status IN ('open','assigned','resolved')
      AND q.due_date<current_date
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
  return {overdue:overdue.rowCount??0,recurrence:recurrence.rowCount??0};
}
