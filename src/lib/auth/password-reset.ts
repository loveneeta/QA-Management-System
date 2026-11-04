import crypto from "crypto";
import { adminPool } from "@/db";

export function hashResetToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export async function createPasswordResetToken(userId: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashResetToken(rawToken);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour expiry

  await adminPool.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt]
  );

  return rawToken;
}

export async function verifyAndConsumeResetToken(rawToken: string): Promise<string | null> {
  if (!rawToken || rawToken.length !== 64) return null;
  const tokenHash = hashResetToken(rawToken);

  const res = await adminPool.query(
    `SELECT id, user_id FROM password_reset_tokens
     WHERE token_hash = $1 AND expires_at > NOW() AND used_at IS NULL`,
    [tokenHash]
  );

  if (res.rows.length === 0) return null;

  const { id, user_id } = res.rows[0];

  // Mark token as consumed immediately
  await adminPool.query(
    `UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`,
    [id]
  );

  return user_id;
}
