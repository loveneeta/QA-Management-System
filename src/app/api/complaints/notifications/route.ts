import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';
import { noticeHref } from '@/lib/notify';

async function sessionFor(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return token ? getSession(token) : null;
}

export async function GET(req: NextRequest) {
  const session = await sessionFor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { tenantId, userId } = session.user;
  const rows = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client =>
    client.query(`SELECT n.id,n.case_id,n.kind,n.message,n.created_at,n.read_at,n.dedupe_key,q.kind case_kind FROM quality_notifications n
      LEFT JOIN quality_cases q ON q.id=n.case_id AND q.tenant_id=n.tenant_id WHERE n.tenant_id=$1 AND n.user_id=$2 ORDER BY n.created_at DESC LIMIT 50`, [tenantId, userId]));
  const notifications = rows.rows.map(({ dedupe_key, case_kind, ...n }) => ({ ...n, href: noticeHref(dedupe_key, n.case_id, case_kind) }));
  return NextResponse.json({ notifications }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PATCH(req: NextRequest) {
  const session = await sessionFor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = z.union([z.object({ id: z.string().uuid() }), z.object({ all: z.literal(true) })]).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid notification ID.' }, { status: 400 });
  const { tenantId, userId } = session.user;
  const result = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client =>
    client.query('UPDATE quality_notifications SET read_at=coalesce(read_at,now()) WHERE tenant_id=$1 AND user_id=$2 AND read_at IS NULL AND ($3::uuid IS NULL OR id=$3) RETURNING id',
      [tenantId, userId, 'id' in parsed.data ? parsed.data.id : null]));
  return NextResponse.json({ success: true, read: result.rowCount });
}
