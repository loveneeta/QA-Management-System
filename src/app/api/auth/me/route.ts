import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { adminPool } from "@/db";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    const res = NextResponse.json({ authenticated: false }, { status: 401 });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const session = await getSession(sessionId);
  if (!session) {
    const res = NextResponse.json({ authenticated: false }, { status: 401 });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const client = await adminPool.connect();
  let availableTenants: unknown[] = [], givenPassword = false;

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const membershipsRes = await client.query(
      `SELECT tm.tenant_id, tm.role_id, c.name AS tenant_name, c.code AS tenant_code, c.logo_url
       FROM tenant_memberships tm
       JOIN companies c ON c.id = tm.tenant_id
       WHERE tm.user_id = $1 AND tm.status = 'active' AND c.status = 'active'
       ORDER BY c.name ASC`,
      [session.user.userId]
    );

    availableTenants = membershipsRes.rows;
    // True while the person still uses the password their administrator typed for them.
    givenPassword = (await client.query(
      `SELECT action FROM audit_logs WHERE entity_type='user' AND entity_id=$1::text AND action IN ('USER_PROVISIONED','AUTH_PASSWORD_CHANGED','AUTH_PASSWORD_RESET_SUCCESS')
       ORDER BY (action<>'USER_PROVISIONED') DESC LIMIT 1`, [session.user.userId]
    )).rows[0]?.action === "USER_PROVISIONED";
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
    givenPassword,
  });
}
