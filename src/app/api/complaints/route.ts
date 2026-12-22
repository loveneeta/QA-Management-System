import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { complaintInput, ComplaintError, createComplaint } from '@/lib/complaints/service';
import { canTransitionComplaint } from '@/lib/complaints/status';
import { withStandardDefects } from '@/lib/quality/defect-catalog';

const managerRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN']);
const reporterRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'EMPLOYEE_REPORTER', 'QA_INSPECTOR', 'PRODUCTION_SUPERVISOR']);
const readAllRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'AUDITOR']);
const updateInput = z.object({
  id: z.string().uuid(),
  status: z.enum(['new','under_review','verified','assigned','in_progress','awaiting_qc','resolved','closed','reopened']),
  ownerId: z.string().uuid().optional(), departmentId: z.string().uuid().optional(),
  dueDate: z.string().date().optional(), note: z.string().trim().max(5000).optional(),
  correctiveAction: z.string().trim().max(5000).optional(),
  effectiveness: z.string().trim().max(5000).optional(),
});

async function actor(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return token ? getSession(token) : null;
}

export async function GET(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { tenantId, userId, roleId } = session.user;
  if (!reporterRoles.has(roleId) && !readAllRoles.has(roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const page = Math.max(1, Math.min(10000, Number(req.nextUrl.searchParams.get('page')) || 1));
  const search = (req.nextUrl.searchParams.get('search') || '').slice(0, 100);
  const data = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const cases = await client.query(
      `SELECT q.id,q.title,q.description,q.status,q.defect_code,q.source,q.created_at,q.updated_at,
              q.owner_id,q.reporter_id,q.department_id,q.due_date,q.corrective_action,q.effectiveness,
              p.sku,o.order_number,d.name department
       FROM quality_cases q JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
       JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id
       LEFT JOIN factory_departments d ON d.id=q.department_id AND d.tenant_id=q.tenant_id
       WHERE q.tenant_id=$1 AND q.kind='complaint'
         AND ($2::boolean OR q.reporter_id=$3 OR q.owner_id=$3)
         AND (q.title ILIKE $4 OR q.id::text ILIKE $4 OR o.order_number ILIKE $4)
       ORDER BY q.created_at DESC,q.id DESC LIMIT 26 OFFSET $5`,
      [tenantId, readAllRoles.has(roleId), userId, `%${search}%`, (page - 1) * 25]
    );
    const visible = cases.rows.slice(0, 25);
    const ids = visible.map(row => row.id);
    const evidence = ids.length ? await client.query(
      `SELECT id,case_id,category,server_received_at FROM quality_case_evidence
       WHERE tenant_id=$1 AND case_id=ANY($2::uuid[]) ORDER BY server_received_at`,
      [tenantId, ids]
    ) : { rows: [] };
    const taxonomy = await client.query(
      'SELECT code,label,category,active FROM quality_defect_taxonomy WHERE tenant_id=$1 ORDER BY label', [tenantId]
    );
    const owners = managerRoles.has(roleId) ? await client.query(
      `SELECT u.id,u.full_name FROM users u JOIN tenant_memberships m ON m.user_id=u.id
       WHERE m.tenant_id=$1 AND m.status='active' AND u.status='active' ORDER BY u.full_name`, [tenantId]
    ) : { rows: [] };
    const departments = managerRoles.has(roleId) ? await client.query(
      'SELECT id,name FROM factory_departments WHERE tenant_id=$1 ORDER BY name', [tenantId]
    ) : { rows: [] };
    return { cases: visible, hasMore: cases.rows.length > 25, evidence: evidence.rows,
      taxonomy: withStandardDefects(taxonomy.rows).filter(row => row.active), owners: owners.rows, departments: departments.rows,
      manager: managerRoles.has(roleId), canReport: reporterRoles.has(roleId), userId };
  });
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!reporterRoles.has(session.user.roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = complaintInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'A valid order, SKU, defect type and 1–5 photos are required.' }, { status: 400 });
  try {
    const complaint = await createComplaint({ tenantId: session.user.tenantId, userId: session.user.userId,
      roleId: session.user.roleId, isSuperAdmin: session.user.isSuperAdmin }, parsed.data);
    return NextResponse.json({ complaint }, { status: 201 });
  } catch (error) {
    if (error instanceof ComplaintError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Complaint creation failed', error);
    return NextResponse.json({ error: 'Complaint could not be created.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!managerRoles.has(session.user.roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = updateInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid complaint transition.' }, { status: 400 });
  const b = parsed.data;
  const { tenantId, userId } = session.user;
  try {
    const updated = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      const current = await client.query('SELECT * FROM quality_cases WHERE tenant_id=$1 AND id=$2 AND kind=\'complaint\' FOR UPDATE', [tenantId, b.id]);
      if (!current.rowCount) throw new ComplaintError('Complaint not found.', 404);
      const old = current.rows[0];
      if (!canTransitionComplaint(old.status, b.status)) throw new ComplaintError('Invalid status transition.', 409);
      if (b.status === 'assigned' && (!b.ownerId && !old.owner_id || !b.departmentId && !old.department_id || !b.dueDate && !old.due_date)) {
        throw new ComplaintError('Owner, department and due date are required for assignment.');
      }
      if (b.status === 'resolved' && !b.correctiveAction && !old.corrective_action) throw new ComplaintError('Resolution details are required.');
      if (b.status === 'closed' && (!b.effectiveness || old.owner_id === userId)) throw new ComplaintError('Independent verification is required to close.');
      if (b.status === 'reopened' && !b.note) throw new ComplaintError('A reopening reason is required.');
      if (b.ownerId) {
        const member = await client.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'", [tenantId, b.ownerId]);
        if (!member.rowCount) throw new ComplaintError('Owner is not an active company member.');
      }
      if (b.departmentId) {
        const dept = await client.query('SELECT 1 FROM factory_departments WHERE tenant_id=$1 AND id=$2', [tenantId, b.departmentId]);
        if (!dept.rowCount) throw new ComplaintError('Department not found.');
      }
      const result = await client.query(
        `UPDATE quality_cases SET status=$3, owner_id=coalesce($4,owner_id),department_id=coalesce($5,department_id),
         due_date=coalesce($6,due_date),corrective_action=coalesce($7,corrective_action),
         effectiveness=CASE WHEN $3='reopened' THEN NULL ELSE coalesce($8,effectiveness) END,
         closed_at=CASE WHEN $3='closed' THEN now() WHEN $3='reopened' THEN NULL ELSE closed_at END,
         updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id,status,updated_at`,
        [tenantId, b.id, b.status, b.ownerId || null, b.departmentId || null, b.dueDate || null,
          b.correctiveAction || null, b.effectiveness || null]
      );
      await client.query(
        'INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',
        [tenantId, b.id, userId, 'status_changed', JSON.stringify({ from: old.status, to: b.status, note: b.note || null })]
      );
      const recipients = [...new Set([old.reporter_id, b.ownerId || old.owner_id].filter(Boolean))];
      for (const recipient of recipients) await client.query(
        `INSERT INTO quality_notifications(tenant_id,user_id,case_id,kind,message,dedupe_key)
         VALUES($1,$2,$3,'status_changed',$4,$5) ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,
        [tenantId, recipient, b.id, `Complaint status: ${b.status.replaceAll('_', ' ')}`,
          `complaint:${b.id}:${b.status}:${result.rows[0].updated_at.toISOString()}`]
      );
      return result.rows[0];
    });
    return NextResponse.json({ complaint: updated });
  } catch (error) {
    if (error instanceof ComplaintError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Complaint transition failed', error);
    return NextResponse.json({ error: 'Complaint could not be updated.' }, { status: 500 });
  }
}
