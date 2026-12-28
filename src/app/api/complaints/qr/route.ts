import { siteUrl } from "@/lib/site-url";
import crypto from 'crypto';
import QRCode from 'qrcode';
import { NextRequest, NextResponse } from 'next/server';
import { getSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { withTenantContext } from '@/db';

function secret(): string {
  const value = process.env.SESSION_SIGNING_KEY || process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error('A session signing key is required for QR links.');
  return value;
}

export async function GET(req: NextRequest) {
  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = cookie ? await getSession(cookie) : null;
  if (!session?.user.tenantId) return NextResponse.json({ error: 'Sign in to use complaint QR links.' }, { status: 401 });
  const { tenantId, userId, roleId } = session.user;
  try {
    const token = req.nextUrl.searchParams.get('token');
    if (token) {
      const [payload, signature] = token.split('.');
      if (!payload || !signature || token.length > 1024) return NextResponse.json({ error: 'Invalid QR link.' }, { status: 400 });
      const actual = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
      const a = Buffer.from(actual); const b = Buffer.from(signature);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return NextResponse.json({ error: 'Invalid QR signature.' }, { status: 403 });
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { t?: string; o?: string; s?: string; e?: number };
      if (decoded.t !== tenantId || !decoded.e || decoded.e < Date.now() ||
          typeof decoded.o !== 'string' || typeof decoded.s !== 'string') {
        return NextResponse.json({ error: 'QR link expired or belongs to another company.' }, { status: 403 });
      }
      return NextResponse.json({ order: decoded.o, sku: decoded.s }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    if (!['QA_MANAGER', 'COMPANY_ADMIN'].includes(roleId)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const order = (req.nextUrl.searchParams.get('order') || '').trim();
    const sku = (req.nextUrl.searchParams.get('sku') || '').trim();
    if (!order || !sku || order.length > 100 || sku.length > 100) return NextResponse.json({ error: 'Order and SKU required.' }, { status: 400 });
    const exists = await withTenantContext({ tenantId, userId, isSuperAdmin: session.user.isSuperAdmin }, async client =>
      client.query(`SELECT 1 FROM production_orders o JOIN production_order_items oi ON oi.order_id=o.id AND oi.tenant_id=o.tenant_id
        JOIN products p ON p.id=oi.product_id AND p.tenant_id=o.tenant_id
        WHERE o.tenant_id=$1 AND o.order_number=$2 AND p.sku=$3 LIMIT 1`, [tenantId, order, sku]));
    if (!exists.rowCount) return NextResponse.json({ error: 'Order/SKU pairing not found.' }, { status: 404 });
    const payload = Buffer.from(JSON.stringify({ t: tenantId, o: order, s: sku, e: Date.now() + 7 * 24 * 60 * 60 * 1000 })).toString('base64url');
    const signature = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
    const url = new URL('/complaints', siteUrl(req));
    url.searchParams.set('ticket', `${payload}.${signature}`);
    const image = await QRCode.toDataURL(url.toString(), { width: 320, margin: 2 });
    return NextResponse.json({ image, url: url.toString(), expiresInDays: 7 }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Complaint QR error', error);
    return NextResponse.json({ error: 'QR service unavailable.' }, { status: 503 });
  }
}
