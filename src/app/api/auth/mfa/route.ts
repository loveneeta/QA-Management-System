import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { getSession, revokeAllUserSessions, sessionDigest, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { verifyPassword } from "@/lib/auth/password";
import {
  generateMfaSecret,
  generateMfaQrCodeUri,
  generateQrCodeDataUrl,
  encryptMfaSecret,
  verifyMfaToken,
  generateRecoveryCodes,
  hashRecoveryCode,
} from "@/lib/auth/mfa";
import { recordAuditEvent } from "@/lib/audit";

const mfaActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup") }),
  z.object({ action: z.literal("verify"), code: z.string().trim().min(6).max(12) }),
  z.object({
    action: z.literal("disable"),
    password: z.string().min(8).max(200),
    code: z.string().trim().max(12).optional(),
    recoveryCode: z.string().trim().max(32).optional(),
  }),
  z.object({
    action: z.literal("admin_reset"),
    targetUserId: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
  }),
]);

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const session = await getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const res = await adminPool.query(
    `SELECT u.mfa_enabled, u.mfa_enabled_at,
            (u.mfa_pending_secret IS NOT NULL) AS setup_pending,
            (SELECT COUNT(*)::int FROM mfa_recovery_codes rc WHERE rc.user_id = u.id AND rc.used_at IS NULL) AS remaining_recovery_codes
     FROM users u
     WHERE u.id = $1`,
    [session.user.userId]
  );

  if (res.rows.length === 0) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  return NextResponse.json(
    {
      mfaEnabled: Boolean(res.rows[0].mfa_enabled),
      mfaEnabledAt: res.rows[0].mfa_enabled_at,
      setupPending: Boolean(res.rows[0].setup_pending),
      remainingRecoveryCodes: res.rows[0].remaining_recovery_codes || 0,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const session = await getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = mfaActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const input = parsed.data;
  const userId = session.user.userId;

  if (input.action === "setup") {
    const plainSecret = generateMfaSecret();
    const encryptedSecret = encryptMfaSecret(plainSecret);
    const otpAuthUri = generateMfaQrCodeUri(session.user.email, plainSecret);
    const qrCodeDataUrl = await generateQrCodeDataUrl(otpAuthUri);

    await adminPool.query(
      `UPDATE users SET mfa_pending_secret = $1 WHERE id = $2`,
      [encryptedSecret, userId]
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId,
      actorRole: session.user.roleId,
      action: "AUTH_MFA_SETUP_INITIATED",
      entityType: "user",
      entityId: userId,
    });

    // Return secret & QR ONLY during initial setup before activation
    return NextResponse.json(
      {
        success: true,
        qrCodeDataUrl,
        otpAuthUri,
        manualKey: plainSecret,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  if (input.action === "verify") {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN;");
      const userRes = await client.query(
        `SELECT mfa_pending_secret FROM users WHERE id = $1 FOR UPDATE`,
        [userId]
      );
      const pending = userRes.rows[0]?.mfa_pending_secret;
      if (!pending) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ error: "No pending MFA setup found. Start setup first." }, { status: 400 });
      }

      if (!verifyMfaToken(input.code, pending)) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ error: "Invalid verification code." }, { status: 400 });
      }

      const recoveryCodes = generateRecoveryCodes(10);
      await client.query(
        `UPDATE users
         SET mfa_enabled = true,
             mfa_secret = mfa_pending_secret,
             mfa_pending_secret = NULL,
             mfa_enabled_at = NOW()
         WHERE id = $1`,
        [userId]
      );
      await client.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);

      for (const code of recoveryCodes) {
        await client.query(
          `INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1, $2)`,
          [userId, hashRecoveryCode(code)]
        );
      }

      // Revoke other active sessions for this user while preserving the current session
      await client.query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [userId, sessionDigest(sessionId)]);

      await client.query("COMMIT;");

      await recordAuditEvent({
        tenantId: session.user.tenantId,
        userId,
        actorRole: session.user.roleId,
        action: "AUTH_MFA_ENABLED",
        entityType: "user",
        entityId: userId,
        changes: { recoveryCodesIssued: recoveryCodes.length },
      });

      return NextResponse.json(
        {
          success: true,
          mfaEnabled: true,
          recoveryCodes,
          warning: "Save these single-use recovery codes now. They will not be shown again.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      await client.query("ROLLBACK;").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  if (input.action === "disable") {
    const client = await adminPool.connect();
    try {
      await client.query("BEGIN;");
      const userRes = await client.query(
        `SELECT password_hash, mfa_enabled, mfa_secret FROM users WHERE id = $1 FOR UPDATE`,
        [userId]
      );
      const user = userRes.rows[0];
      if (!user || !user.mfa_enabled) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ error: "MFA is not currently enabled." }, { status: 400 });
      }

      const pwOk = await verifyPassword(input.password, user.password_hash);
      if (!pwOk) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ error: "Invalid password." }, { status: 401 });
      }

      let secondFactorOk = false;
      if (input.code) {
        secondFactorOk = verifyMfaToken(input.code, user.mfa_secret);
      } else if (input.recoveryCode) {
        const hash = hashRecoveryCode(input.recoveryCode);
        const rc = await client.query(
          `UPDATE mfa_recovery_codes SET used_at = NOW()
           WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id`,
          [userId, hash]
        );
        secondFactorOk = (rc.rowCount || 0) > 0;
      }

      if (!secondFactorOk) {
        await client.query("ROLLBACK;");
        return NextResponse.json({ error: "Valid TOTP code or recovery code required." }, { status: 401 });
      }

      await client.query(
        `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, mfa_pending_secret = NULL, mfa_enabled_at = NULL WHERE id = $1`,
        [userId]
      );
      await client.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [userId]);
      await client.query("COMMIT;");

      await revokeAllUserSessions(userId);

      await recordAuditEvent({
        tenantId: session.user.tenantId,
        userId,
        actorRole: session.user.roleId,
        action: "AUTH_MFA_DISABLED",
        entityType: "user",
        entityId: userId,
      });

      return NextResponse.json(
        { success: true, mfaEnabled: false, sessionsRevoked: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (err) {
      await client.query("ROLLBACK;").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Authorized admin MFA reset (same tenant membership enforced for COMPANY_ADMIN)
  const canReset =
    session.user.isSuperAdmin || hasPermission(session.user.roleId, "company:manage_users");
  if (!canReset) {
    return NextResponse.json({ error: "Forbidden: Only authorized admins can reset MFA." }, { status: 403 });
  }

  if (!session.user.isSuperAdmin) {
    const memCheck = await adminPool.query(
      `SELECT role_id FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 AND status = 'active'`,
      [session.user.tenantId, input.targetUserId]
    );
    if ((memCheck.rowCount || 0) === 0) {
      return NextResponse.json({ error: "Target user not found in your company." }, { status: 404 });
    }
    const superCheck = await adminPool.query(
      `SELECT 1 FROM tenant_memberships WHERE user_id = $1 AND role_id = 'PLATFORM_SUPER_ADMIN' AND status = 'active' LIMIT 1`,
      [input.targetUserId]
    );
    if ((superCheck.rowCount || 0) > 0) {
      return NextResponse.json({ error: "Forbidden: Company admins cannot reset Platform Super Admin MFA." }, { status: 403 });
    }
  }

  await adminPool.query(
    `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, mfa_pending_secret = NULL, mfa_enabled_at = NULL WHERE id = $1`,
    [input.targetUserId]
  );
  await adminPool.query(`DELETE FROM mfa_recovery_codes WHERE user_id = $1`, [input.targetUserId]);
  await revokeAllUserSessions(input.targetUserId);

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId,
    actorRole: session.user.roleId,
    action: "AUTH_MFA_ADMIN_RESET",
    entityType: "user",
    entityId: input.targetUserId,
    changes: { reason: input.reason },
  });

  return NextResponse.json({ success: true, resetUserId: input.targetUserId, sessionsRevoked: true });
}
