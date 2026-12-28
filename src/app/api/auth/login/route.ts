import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { spendPasswordTime, verifyPassword } from "@/lib/auth/password";
import { createSession, sessionDigest, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { verifyMfaToken, hashRecoveryCode } from "@/lib/auth/mfa";
import { rateLimiter } from "@/lib/security/rateLimiter";
import { recordAuditEvent } from "@/lib/audit";

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(200),
  mfaCode: z.string().max(64).optional(),
  recoveryCode: z.string().max(64).optional(),
});

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && /^[0-9a-fA-F.:]+$/.test(first)) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp && /^[0-9a-fA-F.:]+$/.test(realIp)) return realIp;
  return "127.0.0.1";
}

export async function POST(req: NextRequest) {
  const ip = extractClientIp(req);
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

  const { email, password, mfaCode, recoveryCode } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  // Connect before counting the attempt: while the database is waking up no password is checked,
  // so the client's automatic retries must not use up the login limit.
  let client;
  try {
    client = await adminPool.connect();
  } catch (connErr) {
    console.error("Login database connection failure:", connErr);
    return NextResponse.json(
      { error: "Database connectivity error. Authentication service is currently unavailable.", retryable: true },
      { status: 503 }
    );
  }

  // BUG-008 FIX: Shared atomic PostgreSQL-backed rate limiter (persists across instances)
  const windowMs = (parseInt(process.env.RATE_LIMIT_LOGIN_WINDOW_SECONDS || "60", 10) || 60) * 1000;
  const maxPerEmailIp = parseInt(process.env.RATE_LIMIT_LOGIN_MAX || "5", 10) || 5;
  const perAddress = await rateLimiter.check(`login:${ip}:${normalizedEmail}`, {
    windowMs,
    max: maxPerEmailIp,
  });
  // The address can be changed or faked, so the account has its own, looser limit as well.
  const perAccount = perAddress.allowed ? await rateLimiter.check(`login-account:${normalizedEmail}`, { windowMs: 15 * 60 * 1000, max: 30 }) : perAddress;
  const emailLimit = perAccount;

  if (!emailLimit.allowed) {
    client.release();
    await recordAuditEvent({
      action: "AUTH_LOGIN_RATE_LIMITED",
      entityType: "user",
      changes: { email: normalizedEmail, ip, retryAfterSeconds: emailLimit.retryAfter },
      ipAddress: ip,
    }).catch(() => {});
    return NextResponse.json(
      { error: `Too many failed attempts. Try again in ${emailLimit.retryAfter || 60}s.` },
      { status: 429, headers: { "Retry-After": String(emailLimit.retryAfter || 60) } }
    );
  }

  // Opportunistic expired-entry cleanup (1% of requests, non-blocking)
  if (Math.random() < 0.01) {
    void rateLimiter.cleanupExpired();
  }

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const userRes = await client.query(
      `SELECT id, email, password_hash, full_name, status, mfa_enabled, mfa_secret
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [normalizedEmail]
    );

    if (userRes.rows.length === 0) {
      await client.query("ROLLBACK;");
      // Take as long as a real check, so the answer time does not tell which emails have accounts.
      await spendPasswordTime(password);
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const user = userRes.rows[0];

    if (user.status !== "active") {
      await client.query("ROLLBACK;");
      // Generic message to prevent account status enumeration
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const isPasswordValid = await verifyPassword(password, user.password_hash);
    if (!isPasswordValid) {
      await client.query("ROLLBACK;");
      await recordAuditEvent({
        userId: user.id,
        action: "AUTH_LOGIN_FAILED_PASSWORD",
        entityType: "user",
        entityId: user.id,
        ipAddress: ip,
      }).catch(() => {});
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    // Check MFA if enabled (supports TOTP code or single-use recovery code)
    let usedRecoveryCode = false;
    if (user.mfa_enabled) {
      if (!mfaCode && !recoveryCode) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ mfaRequired: true, message: "MFA code required." }, { status: 200 });
      }

      let mfaOk = false;
      if (mfaCode) {
        mfaOk = verifyMfaToken(mfaCode, user.mfa_secret);
      } else if (recoveryCode) {
        const candidateHash = hashRecoveryCode(recoveryCode);
        const recRes = await client.query(
          `UPDATE mfa_recovery_codes
           SET used_at = NOW()
           WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
           RETURNING id`,
          [user.id, candidateHash]
        );
        if ((recRes.rowCount || 0) > 0) {
          mfaOk = true;
          usedRecoveryCode = true;
        }
      }

      if (!mfaOk) {
        await client.query("ROLLBACK;");
        await recordAuditEvent({
          userId: user.id,
          action: "AUTH_MFA_FAILED",
          entityType: "user",
          entityId: user.id,
          changes: { method: recoveryCode ? "recovery_code" : "totp" },
          ipAddress: ip,
        }).catch(() => {});
        return NextResponse.json({ error: "Invalid MFA verification code." }, { status: 401 });
      }
    }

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

    // Clear per-user login rate limit bucket on successful login
    await rateLimiter.reset(`login:${ip}:${normalizedEmail}`).catch(() => {});
    await rateLimiter.reset(`login-account:${normalizedEmail}`).catch(() => {});

    const session = await createSession({
      userId: user.id,
      tenantId: activeTenantId,
      roleId: activeRoleId,
      userAgent,
      ipAddress: ip,
    });

    await recordAuditEvent({
      tenantId: activeTenantId,
      userId: user.id,
      actorRole: activeRoleId,
      action: usedRecoveryCode ? "AUTH_LOGIN_SUCCESS_RECOVERY_CODE" : "AUTH_LOGIN_SUCCESS",
      entityType: "session",
      entityId: sessionDigest(session.sessionId),
      ipAddress: ip,
    });

    const response = NextResponse.json({
      success: true,
      user: session.user,
      ...(usedRecoveryCode ? { recoveryCodeUsed: true } : {}),
    });

    const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const isHttps = forwardedProto === "https" || req.nextUrl.protocol === "https:";
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: session.sessionId,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production" && isHttps,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });

    return response;
  } catch (err) {
    await client.query("ROLLBACK;").catch(() => {});
    console.error("Login error:", err);
    return NextResponse.json({ error: "Authentication service error." }, { status: 500 });
  } finally {
    client.release();
  }
}
