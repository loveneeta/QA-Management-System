import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { hasPermission } from '@/lib/auth/roles';
import { withTenantContext } from '@/db';
import { recordAuditEvent } from '@/lib/audit';
import { assignedInspectionScope, repairOwnerScope } from '@/lib/auth/inspection-scope';
import { loadQualityRequirements, withDefaultPhotoViews } from '@/lib/qc/requirements';

const stages = z.enum(['inline', 'midline', 'final', 'raw_material', 'component', 'white_goods']);
const uuid = z.string().uuid();
const photoInput = z.object({ type: z.literal('photo'), categoryId: uuid, stage: stages,
  code: z.string().trim().min(1).max(50), label: z.string().trim().min(2).max(120),
  guideText: z.string().trim().min(2).max(500), aspectWidth: z.number().int().min(1).max(100),
  aspectHeight: z.number().int().min(1).max(100), required: z.boolean(), active: z.boolean() });
const testInput = z.object({ type: z.literal('test'), categoryId: uuid, productId: uuid.optional(), stage: stages,
  code: z.string().trim().min(1).max(50), title: z.string().trim().min(2).max(120),
  method: z.string().trim().min(3).max(2000), equipment: z.string().trim().max(300).optional(),
  unit: z.string().trim().max(50).optional(), minValue: z.number().optional(), maxValue: z.number().optional(),
  acceptanceCriteria: z.string().trim().min(3).max(2000), required: z.boolean(), published: z.boolean() });
const overrideInput = z.object({ type: z.literal('productTest'), productId: uuid, templateId: uuid,
  enabled: z.boolean(), instructions: z.string().trim().max(2000).optional() });
const input = z.discriminatedUnion('type', [photoInput, testInput, overrideInput]);

async function actor(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return token ? getSession(token) : null;
}

export async function GET(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const role = session.user.roleId;
  if (!['QA_MANAGER','COMPANY_ADMIN','AUDITOR'].includes(role) &&
      !hasPermission(role,'qc:read_assigned')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  if (req.nextUrl.searchParams.get('catalog') === '1') {
    if (!hasPermission(role,'qc:manage_templates')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const { tenantId, userId } = session.user;
    const catalog = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      const [categories,products] = await Promise.all([
        client.query('SELECT id,name,code FROM product_categories WHERE tenant_id=$1 ORDER BY name',[tenantId]),
        client.query('SELECT id,name,sku,category_id FROM products WHERE tenant_id=$1 AND status=\'active\' ORDER BY name',[tenantId]),
      ]);
      return { categories:categories.rows,products:products.rows };
    });
    return NextResponse.json(catalog, { headers:{ 'Cache-Control':'private, no-store' } });
  }
  if (req.nextUrl.searchParams.get('manage') === '1') {
    if (!hasPermission(role,'qc:manage_templates')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const stage = stages.safeParse(req.nextUrl.searchParams.get('stage'));
    const category = uuid.safeParse(req.nextUrl.searchParams.get('categoryId'));
    if (!stage.success || !category.success) return NextResponse.json({ error:'Category and stage required.' },{status:400});
    const { tenantId, userId } = session.user;
    const templates = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      const [photos,tests] = await Promise.all([
        client.query(`SELECT * FROM (SELECT DISTINCT ON(photo_code) * FROM qc_photo_templates WHERE tenant_id=$1 AND category_id=$2 AND stage=$3 ORDER BY photo_code,version DESC) latest ORDER BY photo_code`,[tenantId,category.data,stage.data]),
        client.query(`SELECT * FROM (SELECT DISTINCT ON(test_code) * FROM qc_test_templates WHERE tenant_id=$1 AND category_id=$2 AND stage=$3 ORDER BY test_code,version DESC) latest ORDER BY test_code`,[tenantId,category.data,stage.data]),
      ]);
      return { photos:photos.rows,tests:tests.rows };
    });
    return NextResponse.json(templates,{headers:{'Cache-Control':'private, no-store'}});
  }
  const inspectionParam = req.nextUrl.searchParams.get('inspectionId');
  if (inspectionParam !== null) {
    const id = uuid.safeParse(inspectionParam);
    if (!id.success) return NextResponse.json({ error:'Invalid inspection ID.' }, { status:400 });
    const all = hasPermission(role,'qc:read_all') || hasPermission(role,'reports:view_all') || session.user.isSuperAdmin;
    const { tenantId,userId } = session.user;
    const data = await withTenantContext({ tenantId,userId,isSuperAdmin:session.user.isSuperAdmin }, async client => {
      const found = await client.query(`SELECT qi.product_id,qi.stage,qi.quality_requirements FROM qc_inspections qi
        WHERE qi.tenant_id=$1 AND qi.id=$2 ${all ? '' : `AND (${assignedInspectionScope(role,3)} OR ${repairOwnerScope(3)})`}`,
        all ? [tenantId,id.data] : [tenantId,id.data,userId]);
      if (!found.rowCount) return null;
      const inspection = found.rows[0];
      const requirements=inspection.quality_requirements || await loadQualityRequirements(client,tenantId,inspection.product_id,inspection.stage);
      return {...requirements,photos:withDefaultPhotoViews(requirements.photos||[])};
    });
    if (!data) return NextResponse.json({ error:'Inspection not found.' }, { status:404 });
    return NextResponse.json(data, { headers:{ 'Cache-Control':'private, no-store' } });
  }
  const stage = stages.safeParse(req.nextUrl.searchParams.get('stage'));
  const productId = uuid.safeParse(req.nextUrl.searchParams.get('productId'));
  const sku = req.nextUrl.searchParams.get('sku');
  if (!stage.success || (!productId.success && (!sku || sku.length > 100))) {
    return NextResponse.json({ error: 'Stage and productId or SKU required.' }, { status: 400 });
  }
  const { tenantId, userId } = session.user;
  const data = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const product = await client.query('SELECT id FROM products WHERE tenant_id=$1 AND ($2::uuid IS NOT NULL AND id=$2 OR $3::text IS NOT NULL AND sku=$3) LIMIT 1',
      [tenantId, productId.success ? productId.data : null, sku || null]);
    if (!product.rowCount) return null;
    return loadQualityRequirements(client,tenantId,product.rows[0].id,stage.data);
  });
  if (!data) return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}

class ConfigRuleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function POST(req: NextRequest) {
  const session = await actor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasPermission(session.user.roleId, 'qc:manage_templates')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid template configuration.', details: parsed.error.flatten() }, { status: 400 });
  const b = parsed.data;
  if (b.type === 'test' && b.minValue !== undefined && b.maxValue !== undefined && b.minValue > b.maxValue) {
    return NextResponse.json({ error: 'Minimum value cannot exceed maximum value.' }, { status: 400 });
  }
  const { tenantId, userId } = session.user;
  try {
    const result = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
      if (b.type === 'productTest') {
        const valid = await client.query(`SELECT 1 FROM qc_test_templates t JOIN products p ON p.category_id=t.category_id AND p.tenant_id=t.tenant_id
          WHERE t.tenant_id=$1 AND t.id=$2 AND p.id=$3`, [tenantId, b.templateId, b.productId]);
        if (!valid.rowCount) return null;
        return (await client.query(`INSERT INTO qc_product_test_configs(tenant_id,product_id,template_id,enabled,instructions,approved_by)
          VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,product_id,template_id)
          DO UPDATE SET enabled=excluded.enabled,instructions=excluded.instructions,approved_by=excluded.approved_by
          RETURNING *`, [tenantId, b.productId, b.templateId, b.enabled, b.instructions || null, userId])).rows[0];
      }
      const category = await client.query('SELECT 1 FROM product_categories WHERE tenant_id=$1 AND id=$2', [tenantId, b.categoryId]);
      if (!category.rowCount) return null;
      const table = b.type === 'photo' ? 'qc_photo_templates' : 'qc_test_templates';
      const codeColumn = b.type === 'photo' ? 'photo_code' : 'test_code';
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`${tenantId}:${b.type}:${b.categoryId}:${b.stage}:${b.code}`]
      );
      const version = await client.query(`SELECT coalesce(max(version),0)+1 next FROM ${table} WHERE tenant_id=$1 AND category_id=$2 AND stage=$3 AND ${codeColumn}=$4`,
        [tenantId, b.categoryId, b.stage, b.code]);
      let row;
      if (b.type === 'photo') {
        row = (await client.query(`INSERT INTO qc_photo_templates
          (tenant_id,category_id,stage,photo_code,label,guide_text,aspect_width,aspect_height,required,active,version,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [tenantId,b.categoryId,b.stage,b.code,b.label,b.guideText,b.aspectWidth,b.aspectHeight,b.required,b.active,version.rows[0].next,userId])).rows[0];
      } else {
        row = (await client.query(`INSERT INTO qc_test_templates
          (tenant_id,category_id,stage,test_code,title,method,equipment,unit,min_value,max_value,acceptance_criteria,required,published,version,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
          [tenantId,b.categoryId,b.stage,b.code,b.title,b.method,b.equipment || null,b.unit || null,
            b.minValue ?? null,b.maxValue ?? null,b.acceptanceCriteria,b.required,b.published,version.rows[0].next,userId])).rows[0];
        if (b.productId) {
          const product = await client.query('SELECT 1 FROM products WHERE tenant_id=$1 AND id=$2 AND category_id=$3',
            [tenantId,b.productId,b.categoryId]);
          if (!product.rowCount) throw new ConfigRuleError('Product does not belong to the selected category.', 400);
          await client.query('INSERT INTO qc_product_test_configs(tenant_id,product_id,template_id,approved_by) VALUES($1,$2,$3,$4)',
            [tenantId,b.productId,row.id,userId]);
        }
      }
      return row;
    });
    if (!result) return NextResponse.json({ error: 'Category or template not found.' }, { status: 404 });
    await recordAuditEvent({ tenantId,userId,actorRole:session.user.roleId,action:'QC_TEMPLATE_VERSION_CREATED',
      entityType:b.type === 'photo' ? 'qc_photo_template' : 'qc_test_template',entityId:result.id,
      changes:{ type:b.type, version:result.version || null } });
    return NextResponse.json({ config: result }, { status: 201 });
  } catch (error) {
    if (error instanceof ConfigRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('QC config failed', error);
    return NextResponse.json({ error: 'Configuration could not be saved.' }, { status: 500 });
  }
}
