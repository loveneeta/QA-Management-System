import crypto from 'crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { withTenantContext } from '@/db';
import { deleteTenantFile, saveTenantFile } from '@/lib/storage';
import { STANDARD_DEFECTS } from '@/lib/quality/defect-catalog';

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const MAX_PIXELS = 24_000_000;

export class ComplaintError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export const complaintInput = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(5000),
  sku: z.string().trim().min(1).max(100),
  order: z.string().trim().min(1).max(100),
  defectCode: z.string().trim().min(1).max(50),
  photos: z.array(z.string().min(20)).min(1).max(5),
  photoMetadata: z.array(z.object({capturedAt:z.string().datetime(),source:z.enum(["live_camera","file_picker"])})).max(5).optional(),
});
export type ComplaintInput = z.infer<typeof complaintInput>;

type Actor = { tenantId: string; userId: string; roleId: string; isSuperAdmin?: boolean };

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export async function validatePhoto(payload: string): Promise<Buffer> {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(payload);
  if (!match) throw new ComplaintError('Photographs must be JPEG, PNG or WebP images.');
  if (match[2].length > Math.ceil(MAX_PHOTO_BYTES * 4 / 3) + 8) {
    throw new ComplaintError('Each photograph must be 3 MB or smaller.', 413);
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) throw new ComplaintError('Invalid photograph size.', 413);
  const signature = buffer.subarray(0, 4).toString('hex');
  const isJpeg = signature.startsWith('ffd8ff');
  const isPng = signature === '89504e47';
  const isWebp = buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) throw new ComplaintError('Photograph bytes do not match an allowed image format.');
  try {
    const metadata = await sharp(buffer, { failOn: 'error', limitInputPixels: MAX_PIXELS }).metadata();
    if (!metadata.width || !metadata.height || metadata.width < 200 || metadata.height < 200 ||
        metadata.width * metadata.height > MAX_PIXELS ||
        metadata.format !== (isJpeg ? 'jpeg' : isPng ? 'png' : 'webp')) {
      throw new ComplaintError('Photograph dimensions or format are invalid.');
    }
    await sharp(buffer, { failOn: 'error', limitInputPixels: MAX_PIXELS }).stats();
  } catch (error) {
    if (error instanceof ComplaintError) throw error;
    throw new ComplaintError('Photograph is damaged or cannot be decoded.');
  }
  return buffer;
}

/** One transaction creates a ticket and every photo row; any failed upload removes saved files. */
export async function createComplaint(actor: Actor, input: ComplaintInput, source: 'portal' | 'whatsapp' = 'portal', externalId?: string) {
  const validated = complaintInput.safeParse(input);
  if (!validated.success) throw new ComplaintError('A sales order, SKU, defect type and 1–5 photographs are required.');
  const body = validated.data;
  const photos = await Promise.all(body.photos.map(validatePhoto));
  if (photos.reduce((sum, photo) => sum + photo.length, 0) > MAX_TOTAL_BYTES) {
    throw new ComplaintError('Combined photographs exceed the 12 MB limit.', 413);
  }

  let subfolder = '';
  const saved: string[] = [];
  try {
    return await withTenantContext(actor, async client => {
      const { tenantId, userId } = actor;
      const item = await client.query(
        `SELECT p.id product_id, o.id order_id FROM production_orders o
         JOIN production_order_items oi ON oi.order_id=o.id AND oi.tenant_id=o.tenant_id
         JOIN products p ON p.id=oi.product_id AND p.tenant_id=o.tenant_id
         WHERE o.tenant_id=$1 AND o.order_number=$2 AND p.sku=$3 LIMIT 1`,
        [tenantId, body.order, body.sku]
      );
      if (!item.rowCount) throw new ComplaintError('The SKU is not on the selected sales/production order.');
      const defect = await client.query(
        'SELECT code,active FROM quality_defect_taxonomy WHERE tenant_id=$1 AND code=$2',
        [tenantId, body.defectCode]
      );
      const enabled = defect.rowCount ? defect.rows[0].active : STANDARD_DEFECTS.some(item => item.code === body.defectCode);
      if (!enabled) throw new ComplaintError('Select an active defect type from the controlled list.');
      const company = await client.query('SELECT name FROM companies WHERE id=$1', [tenantId]);
      const ticket = await client.query(
        `INSERT INTO quality_cases
          (tenant_id,kind,title,description,product_id,order_id,reporter_id,status,defect_code,source,whatsapp_message_id)
         VALUES ($1,'complaint',$2,$3,$4,$5,$6,'new',$7,$8,$9) RETURNING id,status,created_at`,
        [tenantId, body.title, body.description, item.rows[0].product_id, item.rows[0].order_id,
          userId, body.defectCode, source, externalId || null]
      );
      const row = ticket.rows[0];
      subfolder = `complaints/${row.id}`;
      for (const photo of photos) {
        const evidenceId = crypto.randomUUID();
        const receivedAt = new Date();
        const originalHash = crypto.createHash('sha256').update(photo).digest('hex');
        const metadata = await sharp(photo).metadata();
        const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${metadata.width}" height="60">
          <rect width="100%" height="100%" fill="#0f172acc"/>
          <text x="12" y="24" fill="white" font-size="14">${escapeXml(company.rows[0]?.name || 'QA')} | ${escapeXml(body.order)} | ${escapeXml(body.sku)}</text>
          <text x="12" y="48" fill="#93c5fd" font-size="12">Ticket ${row.id} | Server ${receivedAt.toISOString()} | ${originalHash.slice(0, 12)}</text>
        </svg>`);
        const watermarked = await sharp(photo, { limitInputPixels: MAX_PIXELS }).rotate()
          .composite([{ input: overlay, gravity: 'south' }]).jpeg({ quality: 88 }).toBuffer();
        const derivative = await sharp(watermarked).resize({ width: 1200, withoutEnlargement: true })
          .webp({ quality: 80 }).toBuffer();
        const originalName = `orig_${evidenceId}.${metadata.format === 'jpeg' ? 'jpg' : metadata.format}`;
        const watermarkedName = `wm_${evidenceId}.jpg`;
        const derivativeName = `drv_${evidenceId}.webp`;
        const orig = await saveTenantFile({ tenantId, subfolder, fileName: originalName, buffer: photo,
          mimeType: `image/${metadata.format}` });
        saved.push(originalName);
        const wm = await saveTenantFile({ tenantId, subfolder, fileName: watermarkedName, buffer: watermarked,
          mimeType: 'image/jpeg' });
        saved.push(watermarkedName);
        const drv = await saveTenantFile({ tenantId, subfolder, fileName: derivativeName, buffer: derivative,
          mimeType: 'image/webp' });
        saved.push(derivativeName);
        await client.query(
          `INSERT INTO quality_case_evidence
            (id,tenant_id,case_id,uploaded_by,original_file_path,watermarked_file_path,derivative_file_path,
             mime_type,file_size_bytes,sha256_original,sha256_watermarked,sha256_derivative,server_received_at,file_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [evidenceId, tenantId, row.id, userId, orig.fileUrl, wm.fileUrl, drv.fileUrl,
            `image/${metadata.format}`, photo.length, originalHash,
            crypto.createHash('sha256').update(watermarked).digest('hex'),
            crypto.createHash('sha256').update(derivative).digest('hex'), receivedAt, originalName]
        );
      }
      await client.query(
        `INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details)
         VALUES($1,$2,$3,'create',$4)`,
        [tenantId, row.id, userId, JSON.stringify({ source, defectCode: body.defectCode,
          photoCount: photos.length, photoMetadata: body.photoMetadata || [] })]
      );
      await client.query(
        `INSERT INTO quality_notifications(tenant_id,user_id,case_id,kind,message,dedupe_key)
         SELECT $1,m.user_id,$2,'complaint_created',$3,$4 FROM tenant_memberships m
         WHERE m.tenant_id=$1 AND m.status='active' AND m.role_id='QA_MANAGER' AND m.user_id<>$5
         ON CONFLICT(tenant_id,user_id,dedupe_key) DO NOTHING`,
        [tenantId, row.id, `New complaint: ${body.title}`, `complaint:${row.id}:created`, userId]
      );
      return { id: row.id as string, status: row.status as string, createdAt: row.created_at as Date, photoCount: photos.length };
    });
  } catch (error) {
    await Promise.all(saved.map(fileName => deleteTenantFile({ tenantId: actor.tenantId, subfolder, fileName }).catch(() => false)));
    throw error;
  }
}
