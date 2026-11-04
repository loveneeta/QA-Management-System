import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { adminPool } from "@/db";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const client = await adminPool.connect();
  let availableTenants: unknown[] = [];

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const membershipsRes = await client.query(
      `SELECT tm.tenant_id, tm.role_id, c.name AS tenant_name, c.code AS tenant_code
       FROM tenant_memberships tm
       JOIN companies c ON c.id = tm.tenant_id
       WHERE tm.user_id = $1 AND tm.status = 'active' AND c.status = 'active'
       ORDER BY c.name ASC`,
      [session.user.userId]
    );

    availableTenants = membershipsRes.rows;
    await client.query("COMMIT;");
  } catch (err) {
    try { await client.query("ROLLBACK;"); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }

  return NextResponse.json({
    authenticated: true,
    user: session.user,
    availableTenants,
  });
}
