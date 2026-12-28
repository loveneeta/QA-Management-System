import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { complaintInput, ComplaintError, createComplaint } from '@/lib/complaints/service';
import { actionFor, canTransitionComplaint, complaintActions, isDismissal } from '@/lib/complaints/status';
import { complaintUpdate, notify } from '@/lib/complaints/notify';
import { invalidateTenantAggregate } from '@/lib/quality/cache';
import { withStandardDefects } from '@/lib/quality/defect-catalog';
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from '@/lib/auth/esignature';

const managerRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN']);
const reporterRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'EMPLOYEE_REPORTER', 'PRODUCTION_STAFF', 'QA_INSPECTOR', 'PRODUCTION_SUPERVISOR']);
const readAllRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'AUDITOR']);
const updateInput = z.object({
  id: z.string().uuid(),
  status: z.enum(['new','under_review','verified','assigned','in_progress','awaiting_qc','resolved','closed','reopened']),
  ownerId: z.string().uuid().optional(), departmentId: z.string().uuid().optional(),
  dueDate: z.string().date().optional(), note: z.string().trim().max(5000).optional(),
  correctiveAction: z.string().trim().max(5000).optional(),
  effectiveness: z.string().trim().max(5000).optional(),
  password: z.string().max(200).optional(),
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
  // People paste the reference shown on screen (C-1234ABCD), which is the start of the record's id.
  const search = (req.nextUrl.searchParams.get('search') || '').trim().replace(/^C-(?=[0-9a-f]{4,8}$)/i, '').slice(0, 100);
  const searchLike = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  if (req.nextUrl.searchParams.get('view') === 'board') {
    // Newest activity per status, with the full count, so a busy status cannot hide the others.
    const board = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, client => client.query(
      `SELECT * FROM (
         SELECT q.id,q.product_id,q.title,q.status,q.defect_code,q.due_date::text,q.created_at,p.sku,p.name product_name,o.order_number,u.full_name owner_name,
           (q.owner_id=$3) IS TRUE mine_to_fix,(q.reporter_id=$3) IS TRUE reported_by_me,
           (SELECT e.id FROM quality_case_evidence e WHERE e.tenant_id=q.tenant_id AND e.case_id=q.id ORDER BY e.server_received_at LIMIT 1) photo_id,
           (q.status NOT IN ('resolved','closed') AND q.due_date<current_date) overdue,
           count(*) OVER (PARTITION BY q.status)::int status_total,
           row_number() OVER (PARTITION BY q.status ORDER BY q.updated_at DESC,q.id DESC)::int position
         FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
         LEFT JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id
         LEFT JOIN users u ON u.id=q.owner_id
         WHERE q.tenant_id=$1 AND q.kind='complaint' AND ($2::boolean OR q.reporter_id=$3 OR q.owner_id=$3)
           AND (q.title ILIKE $4 ESCAPE '\\' OR q.id::text ILIKE $4 ESCAPE '\\' OR concat_ws(' ',o.order_number,p.sku,p.name) ILIKE $4 ESCAPE '\\')
       ) ranked WHERE position<=30 ORDER BY status,position`,
      [tenantId, readAllRoles.has(roleId), userId, searchLike]
    ));
    return NextResponse.json({ cases: board.rows, seesAll: readAllRoles.has(roleId), canReport: reporterRoles.has(roleId) }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const data = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const cases = await client.query(
      `SELECT q.id,q.title,q.description,q.status,q.defect_code,q.source,q.created_at,q.updated_at,
              q.owner_id,q.reporter_id,q.department_id,q.due_date::text,q.corrective_action,q.effectiveness,
              p.sku,o.order_number,d.name department
       FROM quality_cases q JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
       JOIN production_orders o ON o.id=q.order_id AND o.tenant_id=q.tenant_id
       LEFT JOIN factory_departments d ON d.id=q.department_id AND d.tenant_id=q.tenant_id
       WHERE q.tenant_id=$1 AND q.kind='complaint'
         AND ($2::boolean OR q.reporter_id=$3 OR q.owner_id=$3)
         AND (q.title ILIKE $4 ESCAPE '\\' OR q.id::text ILIKE $4 ESCAPE '\\' OR concat_ws(' ',o.order_number,p.sku,p.name) ILIKE $4 ESCAPE '\\')
       ORDER BY q.created_at DESC,q.id DESC LIMIT 26 OFFSET $5`,
      [tenantId, readAllRoles.has(roleId), userId, searchLike, (page - 1) * 25]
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
    invalidateTenantAggregate(session.user.tenantId, ['complaintTrends', 'productRates']);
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
  if (!reporterRoles.has(session.user.roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = updateInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid complaint transition.' }, { status: 400 });
  const b = parsed.data;
  const { tenantId, userId } = session.user;
  try {
    // Closing a complaint is the independent verification, so it is signed.
    const signature = b.status === 'closed'
      ? await confirmSigner(req, { tenantId, userId, roleId: session.user.roleId }, b.password) : null;
    const updated = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      const current = await client.query(`SELECT q.*,p.name product_name,(SELECT e.actor_id FROM quality_case_events e WHERE e.tenant_id=q.tenant_id AND e.case_id=q.id
          AND e.action='status_changed' AND e.details->>'to'='awaiting_qc' ORDER BY e.created_at DESC,e.id DESC LIMIT 1) fixed_by
        FROM quality_cases q LEFT JOIN products p ON p.id=q.product_id AND p.tenant_id=q.tenant_id
        WHERE q.tenant_id=$1 AND q.id=$2 AND q.kind='complaint' FOR UPDATE OF q`, [tenantId, b.id]);
      const old = current.rows[0];
      const manager = managerRoles.has(session.user.roleId);
      // Someone who is not involved must not learn that the complaint exists.
      if (!old || !manager && old.owner_id !== userId && old.reporter_id !== userId) throw new ComplaintError('Complaint not found.', 404);
      if (!canTransitionComplaint(old.status, b.status)) throw new ComplaintError('This complaint has already moved on. Reload to see where it is now.', 409);
      const action = actionFor(old.status, b.status), invalid = isDismissal(old.status, b.status);
      const allowed = complaintActions({ roleId: session.user.roleId, userId }, old);
      if (action === 'confirm' && manager && !allowed.includes('confirm')) throw new ComplaintError('You fixed this or recorded the fix, so another manager must check and close it.');
      if (action ? !allowed.includes(action) : !manager) throw new ComplaintError('You cannot take this step.', 403);
      if (!manager && (b.ownerId || b.departmentId || b.dueDate)) throw new ComplaintError('Only a QA manager can change who fixes this and by when.', 403);
      if (b.status === 'assigned') {
        if (!b.ownerId && !old.owner_id || !b.departmentId && !old.department_id || !b.dueDate && !old.due_date) throw new ComplaintError('Choose who fixes it, their department and a due date.');
        if (b.dueDate && (await client.query('SELECT $1::date<current_date past', [b.dueDate])).rows[0].past) throw new ComplaintError('The due date has already passed. Choose today or later.');
      }
      if (b.status === 'awaiting_qc' && !b.correctiveAction) throw new ComplaintError('Say what was done to fix it.');
      if (action === 'send_back' && !b.note) throw new ComplaintError('Say what still needs fixing.');
      // After a reopening the earlier correction has already failed, so a new one must be described.
      if (b.status === 'resolved' && !b.correctiveAction && !old.corrective_action) throw new ComplaintError('Resolution details are required.');
      if (b.status === 'closed' && !b.effectiveness) throw new ComplaintError(invalid ? 'Say why no action is needed.' : 'Say how you checked the fix.');
      if (b.status === 'reopened' && !b.note) throw new ComplaintError('Say why this is being reopened.');
      if (b.ownerId) {
        const member = await client.query("SELECT 1 FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active' AND role_id=ANY($3)", [tenantId, b.ownerId, [...reporterRoles]]);
        if (!member.rowCount) throw new ComplaintError('Choose an active team member who can work on complaints.');
      }
      if (b.departmentId) {
        const dept = await client.query('SELECT 1 FROM factory_departments WHERE tenant_id=$1 AND id=$2', [tenantId, b.departmentId]);
        if (!dept.rowCount) throw new ComplaintError('Department not found.');
      }
      const result = await client.query(
        `UPDATE quality_cases SET status=$3, owner_id=coalesce($4,owner_id),department_id=coalesce($5,department_id),
         due_date=CASE WHEN $3='reopened' THEN NULL ELSE coalesce($6,due_date) END,corrective_action=CASE WHEN $3='reopened' THEN NULL ELSE coalesce($7,corrective_action) END,
         effectiveness=CASE WHEN $3='reopened' THEN NULL ELSE coalesce($8,effectiveness) END,
         closed_at=CASE WHEN $3='closed' THEN now() WHEN $3='reopened' THEN NULL ELSE closed_at END,
         updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id,status,updated_at`,
        [tenantId, b.id, b.status, b.ownerId || null, b.departmentId || null, b.dueDate || null,
          b.correctiveAction || null, b.effectiveness || null]
      );
      await client.query(
        'INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,$4,$5)',
        [tenantId, b.id, userId, 'status_changed', JSON.stringify({ from: old.status, to: b.status, note: b.note || null, shared: true,
          ...(b.status === 'awaiting_qc' ? { correction: b.correctiveAction } : {}),
          ...(b.status === 'closed' ? { outcome: b.effectiveness, dismissed: invalid } : {}),
          ...(b.status === 'reopened' && old.corrective_action ? { previousCorrection: old.corrective_action } : {}),
          ...(signature ? { signedBy: signature.signerName } : {}) })]
      );
      if (signature) await recordSignature(client, tenantId, signature, { entityType: 'quality_case', entityId: b.id,
        meaning: invalid ? 'Closed the complaint as not valid' : 'Verified the correction and closed the complaint', reason: b.effectiveness });
      await notify(client, tenantId, { ...old, id: b.id, owner_id: b.ownerId || old.owner_id }, userId,
        complaintUpdate(old, b.status, invalid, b.dueDate), `complaint:${b.id}:${b.status}:${result.rows[0].updated_at.toISOString()}`);
      return result.rows[0];
    });
    invalidateTenantAggregate(tenantId, ['complaintTrends', 'productRates']);
    return NextResponse.json({ complaint: updated });
  } catch (error) {
    if (error instanceof SignatureError) return NextResponse.json(signatureErrorBody(error), { status: error.status });
    if (error instanceof ComplaintError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Complaint transition failed', error);
    return NextResponse.json({ error: 'Complaint could not be updated.' }, { status: 500 });
  }
}
