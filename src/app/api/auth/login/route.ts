import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { verifyMfaToken } from "@/lib/auth/mfa";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { recordAuditEvent } from "@/lib/audit";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  mfaCode: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";
  const userAgent = req.headers.get("user-agent") || undefined;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation error", details: parsed.error.format() },
      { status: 400 }
    );
  }

  const { email, password, mfaCode } = parsed.data;

  // Rate limit check
  const rateLimitKey = `login:${ip}:${email.toLowerCase()}`;
  const rateLimit = checkRateLimit(rateLimitKey, 5, 60);
  if (!rateLimit.allowed) {
    await recordAuditEvent({
      action: "AUTH_LOGIN_RATE_LIMITED",
      entityType: "user",
      changes: { email, ip, retryAfterSeconds: rateLimit.retryAfterSeconds },
      ipAddress: ip,
    });
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${rateLimit.retryAfterSeconds}s.` },
      { status: 429 }
    );
  }

  let client;
  try {
    client = await adminPool.connect();
  } catch (connErr) {
    console.error("Login database connection failure:", connErr);
    return NextResponse.json(
      { error: "Database connectivity error. Authentication service is currently unavailable." },
      { status: 503 }
    );
  }

  try {
    await client.query("BEGIN;");
    // Elevate temporarily inside transaction to resolve cross-tenant memberships for the authenticating user
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // Lookup user
    const userRes = await client.query(
      `SELECT id, email, password_hash, full_name, status, mfa_enabled, mfa_secret
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [email]
    );

    if (userRes.rows.length === 0) {
      await client.query("ROLLBACK;");
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const user = userRes.rows[0];

    if (user.status !== "active") {
      await client.query("ROLLBACK;");
      return NextResponse.json({ error: "Account is not active. Contact administrator." }, { status: 403 });
    }

    // Verify password with Argon2id
    const isPasswordValid = await verifyPassword(password, user.password_hash);
    if (!isPasswordValid) {
      await client.query("ROLLBACK;");
      await recordAuditEvent({
        userId: user.id,
        action: "AUTH_LOGIN_FAILED_PASSWORD",
        entityType: "user",
        entityId: user.id,
        ipAddress: ip,
      });
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    // Check MFA if enabled
    if (user.mfa_enabled) {
      if (!mfaCode) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ mfaRequired: true, message: "MFA code required." }, { status: 200 });
      }
      const isMfaValid = verifyMfaToken(mfaCode, user.mfa_secret);
      if (!isMfaValid) {
        await client.query("ROLLBACK;");
        await recordAuditEvent({
          userId: user.id,
          action: "AUTH_MFA_FAILED",
          entityType: "user",
          entityId: user.id,
          ipAddress: ip,
        });
        return NextResponse.json({ error: "Invalid MFA verification code." }, { status: 401 });
      }
    }

    // Resolve tenant memberships
    const memRes = await client.query(
      `SELECT tm.tenant_id, tm.role_id, c.name AS tenant_name, c.status AS tenant_status
       FROM tenant_memberships tm
       JOIN companies c ON c.id = tm.tenant_id
       WHERE tm.user_id = $1 AND tm.status = 'active' AND c.status = 'active'
       ORDER BY tm.created_at ASC`,
      [user.id]
    );

    let activeTenantId: string | null = null;
    let activeRoleId = "EMPLOYEE_REPORTER";

    // Check if user has platform super admin role
    const superMem = memRes.rows.find((m) => m.role_id === "PLATFORM_SUPER_ADMIN");
    if (superMem) {
      activeRoleId = "PLATFORM_SUPER_ADMIN";
      activeTenantId = superMem.tenant_id;
    } else if (memRes.rows.length > 0) {
      activeTenantId = memRes.rows[0].tenant_id;
      activeRoleId = memRes.rows[0].role_id;
    } else {
      await client.query("ROLLBACK;");
      return NextResponse.json(
        { error: "Account has no active company memberships." },
        { status: 403 }
      );
    }

    await client.query("COMMIT;");

    // Create session
    const session = await createSession({
      userId: user.id,
      tenantId: activeTenantId,
      roleId: activeRoleId,
      userAgent,
      ipAddress: ip,
    });

    // Record audit log
    await recordAuditEvent({
      tenantId: activeTenantId,
      userId: user.id,
      actorRole: activeRoleId,
      action: "AUTH_LOGIN_SUCCESS",
      entityType: "session",
      entityId: session.sessionId,
      ipAddress: ip,
    });

    const response = NextResponse.json({
      success: true,
      user: session.user,
    });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: session.sessionId,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: session.expiresAt,
    });

    return response;
  } catch (err: any) {
    try { await client.query("ROLLBACK;"); } catch { /* ignore */ }
    console.error("Login unexpected error:", err);
    return NextResponse.json(
      { error: err.message || "Authentication error occurred." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
