import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const managers = new Set(['QA_MANAGER', 'COMPANY_ADMIN']);
const readers = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'AUDITOR', 'EMPLOYEE_REPORTER', 'PRODUCTION_STAFF', 'QA_INSPECTOR', 'PRODUCTION_SUPERVISOR']);

/** One complaint or CAPA with everything its record page shows. Visibility matches the two list endpoints. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await getSession(token) : null;
  if (!session?.user.tenantId) return reply({ error: 'Unauthorized' }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!readers.has(roleId)) return reply({ error: 'Forbidden' }, 403);
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return reply({ error: 'Invalid record ID.' }, 400);
  const manager = managers.has(roleId);
  const all = manager || roleId === 'AUDITOR';

  try {
    const record = await withTenantContext({ tenantId, userId, isSuperAdmin }, async client => {
      const visible = `($2::boolean OR q.owner_id=$3 OR (q.kind='complaint' AND q.reporter_id=$3)
        OR (q.kind='capa' AND EXISTS(SELECT 1 FROM quality_case_actions a WHERE a.tenant_id=q.tenant_id AND a.case_id=q.id AND a.owner_id=$3)))`;
      const found = (await client.query(
        `SELECT q.id,q.kind,q.product_id,q.title,q.description,q.status,q.defect_code,q.source,q.created_at,q.updated_at,q.closed_at,q.due_date::text,
                q.owner_id,q.reporter_id,q.parent_id,q.root_cause,q.suspected_root_cause,q.confirmed_root_cause,
                q.corrective_action,q.preventive_action,q.effectiveness,
                (q.status NOT IN ('resolved','closed') AND q.due_date<current_date) IS TRUE overdue,
                p.sku,p.name product_name,o.order_number,d.name department,owner.full_name owner_name,reporter.full_name reporter_name
         FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
         LEFT JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id
         LEFT JOIN factory_departments d ON d.id=q.department_id AND d.tenant_id=q.tenant_id
         LEFT JOIN users owner ON owner.id=q.owner_id LEFT JOIN users reporter ON reporter.id=q.reporter_id
         WHERE q.tenant_id=$1 AND q.id=$4 AND ${visible}`, [tenantId, all, userId, id])).rows[0];
      if (!found) return null;
      const evidence = (await client.query(
        'SELECT id,category,server_received_at,uploaded_by FROM quality_case_evidence WHERE tenant_id=$1 AND case_id=$2 ORDER BY server_received_at', [tenantId, id])).rows;
      const actions = found.kind === 'capa' ? (await client.query(
        `SELECT a.id,a.description,a.owner_id,u.full_name owner_name,a.due_date::text,a.completed_at,a.completion_note,
                (a.completed_at IS NULL AND a.due_date<current_date) overdue
         FROM quality_case_actions a LEFT JOIN users u ON u.id=a.owner_id
         WHERE a.tenant_id=$1 AND a.case_id=$2 ORDER BY a.completed_at IS NOT NULL,a.due_date,a.created_at`, [tenantId, id])).rows : [];
      const related = (await client.query(
        `SELECT q.id,q.kind,q.title,q.status FROM quality_cases q
         WHERE q.tenant_id=$1 AND (q.id=$5 OR q.parent_id=$4) AND ${visible} ORDER BY q.created_at DESC LIMIT 50`,
        [tenantId, all, userId, id, found.parent_id])).rows;
      const events = all ? (await client.query(
        `SELECT e.id,e.action,e.created_at,e.details,u.full_name actor_name FROM quality_case_events e LEFT JOIN users u ON u.id=e.actor_id
         WHERE e.tenant_id=$1 AND e.case_id=$2 ORDER BY e.created_at DESC,e.id DESC LIMIT 200`, [tenantId, id])).rows : null;
      // Everyone on a complaint can follow its progress. Notes written before they were shared stay with managers.
      const steps = found.kind === 'complaint' ? (await client.query(
        `SELECT e.id,e.action,e.created_at,e.details,u.full_name actor_name,e.actor_id FROM quality_case_events e LEFT JOIN users u ON u.id=e.actor_id
         WHERE e.tenant_id=$1 AND e.case_id=$2 ORDER BY e.created_at,e.id LIMIT 300`, [tenantId, id])).rows : [];
      const timeline = steps.map(e => { const d = e.details || {}, open = all || d.shared === true;
        return { id: e.id, action: e.action, at: e.created_at, actor: e.actor_name, from: d.from || null, to: d.to || null, dismissed: d.dismissed === true, category: d.category || null,
          text: open ? d.comment || d.correction || d.outcome || d.note || null : null }; });
      found.fixed_by = steps.filter(e => e.action === 'status_changed' && e.details?.to === 'awaiting_qc').at(-1)?.actor_id || null;
      const owners = manager ? (await client.query(
        `SELECT u.id,u.full_name FROM users u JOIN tenant_memberships m ON m.user_id=u.id
         WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' AND m.role_id NOT IN ('AUDITOR','INTEGRATION_SERVICE') ORDER BY u.full_name LIMIT 500`, [tenantId])).rows : [];
      const departments = manager ? (await client.query(
        'SELECT id,name FROM factory_departments WHERE tenant_id=$1 ORDER BY name LIMIT 500', [tenantId])).rows : [];
      return { record: found, evidence, actions, related, events, timeline, owners, departments, manager, userId, roleId, userName: session.user.fullName };
    });
    return record ? reply(record) : reply({ error: 'Record not found, or you do not have access to it.' }, 404);
  } catch (error) {
    console.error('quality case GET', error);
    return reply({ error: 'This record could not be loaded.' }, 500);
  }
}
