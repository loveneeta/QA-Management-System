import type { PoolClient } from 'pg';
import { createHash } from 'node:crypto';

// Generic photo views are suggestions; companies can replace them with approved templates.
export const defaultPhotoViews = [
  ['front','Front view'],['back','Back view'],['left','Left side'],
  ['right','Right side'],['detail','Joinery / hardware detail'],
].map(([photo_code,label])=>({photo_code,label,guide_text:`Capture a clear ${label.toLowerCase()} of this piece.`,
  aspect_width:4,aspect_height:3,required:false,active:true,version:1}));
export function withDefaultPhotoViews(photos: typeof defaultPhotoViews) {
  return [...defaultPhotoViews.filter(view=>!photos.some(photo=>photo.photo_code===view.photo_code)),...photos];
}

// Capture the effective configuration when an inspection starts. Template rows
// are versioned; product overrides can change, so retain their values as well.
export async function loadQualityRequirements(
  client: PoolClient, tenantId: string, productId: string, stage: string,
) {
  const product = await client.query(
    'SELECT id,category_id,sku FROM products WHERE tenant_id=$1 AND id=$2',
    [tenantId, productId],
  );
  if (!product.rowCount) throw new Error('Product not found.');
  const p = product.rows[0];
  const checklist = await client.query(
    `SELECT id,version,reference,items,product_id FROM qc_checklist_versions
     WHERE tenant_id=$1 AND stage=$2 AND category_id=$4 AND (product_id=$3 OR product_id IS NULL)
     ORDER BY (product_id IS NOT NULL) DESC,version DESC LIMIT 1`,
    [tenantId, stage, productId, p.category_id],
  );
  const photos = await client.query(
    `SELECT * FROM (SELECT DISTINCT ON (photo_code) id,photo_code,label,guide_text,aspect_width,aspect_height,required,active,version
      FROM qc_photo_templates WHERE tenant_id=$1 AND category_id=$2 AND stage=$3
      ORDER BY photo_code,version DESC) latest WHERE active ORDER BY photo_code`,
    [tenantId, p.category_id, stage],
  );
  const tests = await client.query(
    `SELECT * FROM (SELECT DISTINCT ON (t.test_code) t.id,t.test_code,t.title,t.method,t.equipment,t.unit,
      t.min_value,t.max_value,t.acceptance_criteria,t.required,t.published,t.version,
      coalesce(c.enabled,true) enabled,coalesce(c.instructions,'') product_instructions,
      c.id product_config_id,c.approved_by product_config_approved_by
      FROM qc_test_templates t LEFT JOIN qc_product_test_configs c ON c.tenant_id=t.tenant_id AND c.template_id=t.id AND c.product_id=$4
      WHERE t.tenant_id=$1 AND t.category_id=$2 AND t.stage=$3 ORDER BY t.test_code,t.version DESC) latest
      WHERE published AND enabled ORDER BY test_code`,
    [tenantId, p.category_id, stage, p.id],
  );
  const pinnedTests = tests.rows.map(test => ({
    ...test,
    product_config_revision: createHash('sha256').update(JSON.stringify([
      p.id, test.id, test.product_config_id, test.product_instructions, test.product_config_approved_by,
    ])).digest('hex'),
  }));
  return { format_version: 2, captured_at: new Date().toISOString(), product: p,
    checklist: checklist.rows[0] || null, photos: withDefaultPhotoViews(photos.rows), tests: pinnedTests };
}

export type QualityRequirements = Awaited<ReturnType<typeof loadQualityRequirements>>;
