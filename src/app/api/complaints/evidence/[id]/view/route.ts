import crypto from 'crypto';
import path from 'path';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { getTenantFile } from '@/lib/storage';
import { recordAuditEvent } from '@/lib/audit';

const allRoles = new Set(['QA_MANAGER', 'COMPANY_ADMIN', 'AUDITOR']);
const reporterRoles = new Set(['EMPLOYEE_REPORTER', 'PRODUCTION_STAFF', 'QA_INSPECTOR', 'PRODUCTION_SUPERVISOR']);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Invalid evidence ID.' }, { status: 400 });
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await getSession(token) : null;
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { tenantId, userId, roleId } = session.user;
  if (!allRoles.has(roleId) && !reporterRoles.has(roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const variant = req.nextUrl.searchParams.get('variant');
  if (variant && !['original', 'watermarked', 'derivative', 'thumb'].includes(variant)) {
    return NextResponse.json({ error: 'Invalid image variant.' }, { status: 400 });
  }
  if (variant === 'original' && !allRoles.has(roleId)) return NextResponse.json({ error: 'Original access is restricted.' }, { status: 403 });
  const record = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const result = await client.query(
      `SELECT e.case_id,q.kind,e.original_file_path,e.watermarked_file_path,e.derivative_file_path,
              e.mime_type,e.sha256_original,e.sha256_watermarked,e.sha256_derivative
       FROM quality_case_evidence e JOIN quality_cases q ON q.tenant_id=e.tenant_id AND q.id=e.case_id
       WHERE e.tenant_id=$1 AND e.id=$2 AND ($3::boolean OR q.reporter_id=$4 OR q.owner_id=$4 OR EXISTS
         (SELECT 1 FROM quality_case_actions a WHERE a.tenant_id=q.tenant_id AND a.case_id=q.id AND a.owner_id=$4))`,
      [tenantId, id, allRoles.has(roleId), userId]
    );
    return result.rows[0] || null;
  });
  if (!record) return NextResponse.json({ error: 'Evidence not found.' }, { status: 404 });
  const thumb = variant === 'thumb', choice = thumb ? 'derivative' : variant || 'derivative';
  const filePath = choice === 'original' ? record.original_file_path :
    choice === 'derivative' ? record.derivative_file_path : record.watermarked_file_path;
  const expectedHash = choice === 'original' ? record.sha256_original :
    choice === 'derivative' ? record.sha256_derivative : record.sha256_watermarked;
  if (!filePath || !expectedHash) return NextResponse.json({ error: 'Image variant unavailable.' }, { status: 404 });
  const file = await getTenantFile({ tenantId, subfolder: `${record.kind === 'capa' ? 'capa' : 'complaints'}/${record.case_id}`, fileName: path.basename(filePath) });
  if (!file) return NextResponse.json({ error: 'Evidence file missing.' }, { status: 404 });
  if (crypto.createHash('sha256').update(file.buffer).digest('hex') !== expectedHash) {
    return NextResponse.json({ error: 'Evidence checksum mismatch.' }, { status: 500 });
  }
  if (thumb) {
    // A board shows dozens of these at once. Opening the photo itself is what gets logged.
    const small = await sharp(file.buffer).resize({ width: 320, height: 240, fit: 'cover' }).webp({ quality: 72 }).toBuffer();
    return new NextResponse(new Uint8Array(small), { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
  }
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: 'EVIDENCE_VIEWED',
    entityType: 'quality_case_evidence', entityId: id, changes: { variant: choice, caseId: record.case_id } });
  const contentType = choice === 'derivative' ? 'image/webp' : choice === 'original' ? record.mime_type : 'image/jpeg';
  const ext = contentType === 'image/webp' ? 'webp' : contentType === 'image/png' ? 'png' : 'jpg';
  return new NextResponse(new Uint8Array(file.buffer), { headers: {
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="complaint-${id}.${ext}"`,
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
