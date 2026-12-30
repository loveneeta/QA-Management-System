import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";
import { getSession, revokeOtherSessions, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { rateLimiter } from "@/lib/security/rateLimiter";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const input = z.object({ current: z.string().min(1).max(200), next: z.string().min(1).max(200) });

/** Change your own password. Everywhere else you are signed in is signed out. */
export async function POST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value || "", session = await getSession(token);
  if (!session) return reply({ error: "Unauthorized" }, 401);
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Enter your current password and a new one." }, 400);
  const { userId, tenantId, roleId, email } = session.user, { current, next } = parsed.data;
  const limit = await rateLimiter.check(`password:${userId}`, { windowMs: 5 * 60 * 1000, max: 5 });
  if (!limit.allowed) return reply({ error: "Too many attempts. Try again in a few minutes." }, 429);
  const stored = (await adminPool.query("SELECT password_hash FROM users WHERE id=$1", [userId])).rows[0]?.password_hash;
  if (!(await verifyPassword(current, stored))) return reply({ error: "Your current password is not right." }, 403);
  const problem = current === next ? "The new password must be different." : passwordProblem(next, email);
  if (problem) return reply({ error: problem }, 400);
  await adminPool.query("UPDATE users SET password_hash=$1, updated_at=now() WHERE id=$2", [await hashPassword(next), userId]);
  const signedOut = await revokeOtherSessions(userId, token);
  await adminPool.query("UPDATE password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
  await rateLimiter.reset(`password:${userId}`);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "AUTH_PASSWORD_CHANGED", entityType: "user", entityId: userId });
  return reply({ success: true, signedOut });
}

/** Sign out of every other phone and computer. */
export async function DELETE(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value || "", session = await getSession(token);
  if (!session) return reply({ error: "Unauthorized" }, 401);
  const { userId, tenantId, roleId } = session.user, signedOut = await revokeOtherSessions(userId, token);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "AUTH_OTHER_SESSIONS_ENDED", entityType: "user", entityId: userId, changes: { signedOut } });
  return reply({ success: true, signedOut });
}
