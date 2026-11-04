import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { hashPassword } from "@/lib/auth/password";
import { createPasswordResetToken, verifyAndConsumeResetToken } from "@/lib/auth/password-reset";
import { revokeAllUserSessions } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { recordAuditEvent } from "@/lib/audit";

const requestResetSchema = z.object({
  email: z.string().email(),
});

const confirmResetSchema = z.object({
  token: z.string().length(64),
  newPassword: z.string().min(8),
});

// Request password reset token
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Action branch: check if confirm or request
  if (typeof body === "object" && body !== null && "token" in body) {
    // Confirm password reset
    const parsed = confirmResetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid token or password requirements not met." }, { status: 400 });
    }

    const { token, newPassword } = parsed.data;
    const userId = await verifyAndConsumeResetToken(token);

    if (!userId) {
      return NextResponse.json({ error: "Invalid or expired reset token." }, { status: 400 });
    }

    // Hash new password using Argon2id
    const newHash = await hashPassword(newPassword);

    await adminPool.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [newHash, userId]
    );

    // Revoke all existing sessions for this user for security
    await revokeAllUserSessions(userId);

    await recordAuditEvent({
      userId,
      action: "AUTH_PASSWORD_RESET_SUCCESS",
      entityType: "user",
      entityId: userId,
      ipAddress: ip,
    });

    return NextResponse.json({ success: true, message: "Password reset successful. All active sessions revoked." });
  }

  // Request password reset
  const parsed = requestResetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  }

  const { email } = parsed.data;

  // Rate limit
  const rateLimitKey = `reset:${ip}:${email.toLowerCase()}`;
  const rateLimit = checkRateLimit(rateLimitKey, 3, 300);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many reset requests. Please wait." }, { status: 429 });
  }

  const userRes = await adminPool.query(
    `SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND status = 'active'`,
    [email]
  );

  let generatedToken: string | null = null;
  if (userRes.rows.length > 0) {
    const userId = userRes.rows[0].id;
    generatedToken = await createPasswordResetToken(userId);
    await recordAuditEvent({
      userId,
      action: "AUTH_PASSWORD_RESET_REQUESTED",
      entityType: "user",
      entityId: userId,
      ipAddress: ip,
    });
  }

  // Anti-enumeration: Always return 200 with standard response regardless of user existence
  return NextResponse.json({
    success: true,
    message: "If an active account exists for that email, a password reset link has been dispatched.",
    // In local development, return token for testing convenience
    ...(process.env.APP_ENV === "development" && generatedToken ? { devToken: generatedToken } : {}),
  });
}
