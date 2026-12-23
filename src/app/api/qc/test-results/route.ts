import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { hasPermission } from '@/lib/auth/roles';
import { assignedInspectionScope } from '@/lib/auth/inspection-scope';
import { withTenantContext } from '@/db';
import { recordAuditEvent } from '@/lib/audit';

const uuid = z.string().uuid();
const input = z.object({ inspectionId: uuid, templateId: uuid, result: z.enum(['pass','fail','na']),
  measuredValue: z.number().nullable().optional(), observation: z.string().trim().max(3000).optional(),
  evidenceId: uuid.optional() });

async function actor(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return token ? getSession(token) : null;
}

export async function GET(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const inspectionId = uuid.safeParse(req.nextUrl.searchParams.get('inspectionId'));
  if (!inspectionId.success) return NextResponse.json({ error: 'Inspection ID required.' }, { status: 400 });
  const { tenantId, userId, roleId } = session.user;
  const all = hasPermission(roleId,'qc:read_all') || hasPermission(roleId,'reports:view_all') || session.user.isSuperAdmin;
  if (!all && !hasPermission(roleId,'qc:read_assigned')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const data = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const inspection = await client.query(`SELECT qi.id FROM qc_inspections qi WHERE qi.tenant_id=$1 AND qi.id=$2
      ${all ? '' : `AND ${assignedInspectionScope(roleId, 3)}`}`,
      all ? [tenantId, inspectionId.data] : [tenantId, inspectionId.data, userId]);
    if (!inspection.rowCount) return null;
    const results = await client.query(`SELECT r.id,r.template_id,r.result,r.measured_value,r.observation,r.evidence_id,r.tested_at,
      t.test_code,t.title,t.version,t.unit,t.method,t.acceptance_criteria
      FROM qc_test_results r JOIN qc_test_templates t ON t.id=r.template_id AND t.tenant_id=r.tenant_id
      WHERE r.tenant_id=$1 AND r.inspection_id=$2 ORDER BY t.test_code`, [tenantId,inspectionId.data]);
    return results.rows;
  });
  if (!data) return NextResponse.json({ error: 'Inspection not found.' }, { status: 404 });
  return NextResponse.json({ results: data }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = session.user.roleId;
  const canAll = hasPermission(role,'qc:update_all');
  if (!canAll && !hasPermission(role,'qc:update_assigned')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid test result.' }, { status: 400 });
  const b = parsed.data;
  const { tenantId, userId } = session.user;
  try {
    const result = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      const inspection = await client.query(`SELECT i.id,i.inspector_id,i.status,i.stage,i.product_id,i.quality_requirements,p.category_id
        FROM qc_inspections i JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id
        WHERE i.tenant_id=$1 AND i.id=$2 FOR UPDATE`, [tenantId,b.inspectionId]);
      if (!inspection.rowCount) return { error: 'Inspection not found.', status: 404 };
      const i = inspection.rows[0];
      if (!canAll && i.inspector_id !== userId) return { error: 'Inspection is not assigned to you.', status: 403 };
      if (!['draft','assigned','in_progress'].includes(i.status)) return { error: 'Submitted inspections are immutable.', status: 409 };
      const pinned = i.quality_requirements;
      if (pinned && !pinned.tests.some((test: { id: string }) => test.id === b.templateId)) {
        return { error: 'Test is not part of this inspection’s saved requirements.', status: 400 };
      }
      const template = await client.query(`SELECT t.* FROM qc_test_templates t
        WHERE t.tenant_id=$1 AND t.id=$2 AND ($6::boolean OR (t.category_id=$3 AND t.stage=$4)) AND t.published
          AND ($6::boolean OR NOT EXISTS (SELECT 1 FROM qc_test_templates newer WHERE newer.tenant_id=t.tenant_id
            AND newer.category_id=t.category_id AND newer.stage=t.stage AND newer.test_code=t.test_code AND newer.version>t.version))
          AND ($6::boolean OR NOT EXISTS (SELECT 1 FROM qc_product_test_configs c WHERE c.tenant_id=t.tenant_id
            AND c.product_id=$5 AND c.template_id=t.id AND NOT c.enabled))`,
        [tenantId,b.templateId,i.category_id,i.stage,i.product_id,!!pinned]);
      if (!template.rowCount) return { error: 'Published test template not available for this product.', status: 400 };
      const t = template.rows[0];
      if (b.result === 'na' && t.required) return { error: 'Required tests cannot be marked not applicable.', status: 400 };
      if (b.result === 'na' && !b.observation) return { error: 'Explain why this test is not applicable.', status: 400 };
      if (b.result !== 'na' && (t.min_value !== null || t.max_value !== null) && b.measuredValue == null) {
        return { error: 'Enter the measured value for this test.', status: 400 };
      }
      let computed = b.result;
      if (b.measuredValue !== undefined && b.measuredValue !== null && (t.min_value !== null || t.max_value !== null)) {
        const below = t.min_value !== null && b.measuredValue < Number(t.min_value);
        const above = t.max_value !== null && b.measuredValue > Number(t.max_value);
        computed = below || above ? 'fail' : b.result;
      }
      if (b.evidenceId) {
        const evidence = await client.query('SELECT 1 FROM qc_evidence WHERE tenant_id=$1 AND id=$2 AND inspection_id=$3',
          [tenantId,b.evidenceId,b.inspectionId]);
        if (!evidence.rowCount) return { error: 'Evidence is not linked to this inspection.', status: 400 };
      }
      const saved = await client.query(`INSERT INTO qc_test_results
        (tenant_id,inspection_id,template_id,result,measured_value,observation,evidence_id,tested_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT(tenant_id,inspection_id,template_id) DO UPDATE SET result=excluded.result,
          measured_value=excluded.measured_value,observation=excluded.observation,evidence_id=excluded.evidence_id,
          tested_by=excluded.tested_by,tested_at=now() RETURNING *`,
        [tenantId,b.inspectionId,b.templateId,computed,b.measuredValue ?? null,b.observation || null,b.evidenceId || null,userId]);
      return { result: saved.rows[0] };
    });
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
    await recordAuditEvent({ tenantId,userId,actorRole:role,action:'QC_TEST_RESULT_SAVED',entityType:'qc_test_result',
      entityId:result.result.id,changes:{ inspectionId:b.inspectionId,templateId:b.templateId,result:result.result.result } });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    console.error('QC test result error', error);
    return NextResponse.json({ error: 'Test result could not be saved.' }, { status: 500 });
  }
}
