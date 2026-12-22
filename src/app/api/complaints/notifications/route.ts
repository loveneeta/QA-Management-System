import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';

async function sessionFor(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return token ? getSession(token) : null;
}

export async function GET(req: NextRequest) {
  const session = await sessionFor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { tenantId, userId } = session.user;
  const rows = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client =>
    client.query(`SELECT id,case_id,kind,message,created_at,read_at FROM quality_notifications
      WHERE tenant_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 50`, [tenantId, userId]));
  return NextResponse.json({ notifications: rows.rows }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PATCH(req: NextRequest) {
  const session = await sessionFor(req);
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const parsed = z.object({ id: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid notification ID.' }, { status: 400 });
  const { tenantId, userId } = session.user;
  const result = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client =>
    client.query('UPDATE quality_notifications SET read_at=coalesce(read_at,now()) WHERE tenant_id=$1 AND user_id=$2 AND id=$3 RETURNING id',
      [tenantId, userId, parsed.data.id]));
  if (!result.rowCount) return NextResponse.json({ error: 'Notification not found.' }, { status: 404 });
  return NextResponse.json({ success: true });
}
