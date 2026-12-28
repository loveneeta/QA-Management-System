import type pg from "pg";
import type { NextRequest } from "next/server";
import { adminPool } from "@/db";
import { verifyPassword } from "@/lib/auth/password";
import { recordAuditEvent } from "@/lib/audit";
import { rateLimiter } from "@/lib/security/rateLimiter";

const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export interface Signer {
  tenantId: string;
  userId: string;
  roleId: string;
}

/** Proof that the signer re-entered their password. Only `confirmSigner` creates it; it never holds the password. */
export interface ElectronicSignature {
  signerId: string;
  signerName: string;
  signerRole: string;
  method: "password";
  ipAddress: string;
}

export class SignatureError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) {
    super(message);
  }
}

export function signatureErrorBody(error: SignatureError) {
  return { error: error.message, signatureError: true };
}

function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
}

/** Re-authenticate the signed-in user before a decision is recorded. */
export async function confirmSigner(req: NextRequest, signer: Signer, password: string | undefined): Promise<ElectronicSignature> {
  if (!password) throw new SignatureError("Enter your password to sign this decision.", 400);

  const ipAddress = clientIp(req);
  // Keyed on the account, not the address, so changing address does not give more guesses.
  const key = `esign:${signer.userId}`;
  const limit = await rateLimiter.check(key, { windowMs: WINDOW_MS, max: MAX_ATTEMPTS });
  if (!limit.allowed) {
    const seconds = limit.retryAfter || WINDOW_MS / 1000;
    throw new SignatureError(`Too many incorrect passwords. Try again in ${Math.ceil(seconds / 60)} min.`, 429, seconds);
  }

  const client = await adminPool.connect();
  let user: { full_name: string; password_hash: string } | undefined;
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    user = (await client.query(
      "SELECT full_name, password_hash FROM users WHERE id = $1 AND status = 'active'", [signer.userId]
    )).rows[0];
    await client.query("COMMIT;");
  } catch (error) {
    await client.query("ROLLBACK;").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    await recordAuditEvent({
      tenantId: signer.tenantId, userId: signer.userId, actorRole: signer.roleId,
      action: "ELECTRONIC_SIGNATURE_FAILED", entityType: "user", entityId: signer.userId, ipAddress,
    }).catch(() => {});
    throw new SignatureError("Incorrect password. The decision was not recorded.", 403);
  }

  await rateLimiter.reset(key).catch(() => {});
  return { signerId: signer.userId, signerName: user.full_name, signerRole: signer.roleId, method: "password", ipAddress };
}

/**
 * Write the signature to the append-only audit log on the caller's transaction,
 * so a decision can never be saved without its signature.
 */
export async function recordSignature(
  client: pg.PoolClient,
  tenantId: string,
  signature: ElectronicSignature,
  record: { entityType: string; entityId: string; meaning: string; reason?: string | null }
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (tenant_id, user_id, actor_role, action, entity_type, entity_id, changes, ip_address)
     VALUES ($1, $2, $3, 'ELECTRONIC_SIGNATURE', $4, $5, $6, $7)`,
    [tenantId, signature.signerId, signature.signerRole, record.entityType, record.entityId,
      JSON.stringify({ signedBy: signature.signerName, method: signature.method, meaning: record.meaning, reason: record.reason || null }),
      signature.ipAddress]
  );
}
