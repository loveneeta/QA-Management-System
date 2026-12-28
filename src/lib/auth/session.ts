import crypto from "crypto";
import { appPool, adminPool } from "@/db";

export const SESSION_COOKIE_NAME = process.env.SESSION_COOKIE_NAME || "qa_session";
const SESSION_DURATION_HOURS = parseInt(process.env.SESSION_DURATION_HOURS || "12", 10);

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
  tenantId: string | null;
  tenantName: string | null;
  roleId: string;
  isSuperAdmin: boolean;
  mfaEnabled: boolean;
}

export interface SessionData {
  sessionId: string;
  user: SessionUser;
  expiresAt: Date;
}

/**
 * Generate a cryptographically secure session ID
 */
export function generateSessionId(): string {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * What the database and the activity log may know about a session. The cookie holds the real token,
 * so reading the sessions table, a backup or the log is not enough to act as somebody else.
 */
export function sessionDigest(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Create a new user session in the database
 */
export async function createSession(params: {
  userId: string;
  tenantId: string | null;
  roleId: string;
  userAgent?: string;
  ipAddress?: string;
}): Promise<SessionData> {
  const sessionId = generateSessionId();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_HOURS * 60 * 60 * 1000);

  await adminPool.query(
    `INSERT INTO sessions (id, user_id, tenant_id, role_id, expires_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      sessionDigest(sessionId),
      params.userId,
      params.tenantId,
      params.roleId,
      expiresAt,
      params.userAgent || null,
      params.ipAddress || null,
    ]
  );

  const session = await getSession(sessionId);
  if (!session) {
    throw new Error("Failed to create and verify session.");
  }
  return session;
}

/**
 * Validate and retrieve a session by ID
 */
export async function getSession(sessionId: string): Promise<SessionData | null> {
  if (!sessionId || sessionId.length !== 64) {
    return null;
  }

  const res = await adminPool.query(
    `SELECT s.id AS session_id, s.expires_at, s.tenant_id, s.role_id AS session_role,
            tm.role_id AS membership_role, tm.status AS membership_status,
            EXISTS(SELECT 1 FROM tenant_memberships pm WHERE pm.user_id=s.user_id
              AND pm.role_id='PLATFORM_SUPER_ADMIN' AND pm.status='active') AS platform_admin,
            u.id AS user_id, u.email, u.full_name, u.status AS user_status, u.mfa_enabled,
            c.name AS tenant_name, c.status AS tenant_status
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN tenant_memberships tm ON tm.user_id=s.user_id AND tm.tenant_id=s.tenant_id
     LEFT JOIN companies c ON c.id = s.tenant_id
     WHERE s.id = $1 AND s.expires_at > NOW()`,
    [sessionDigest(sessionId)]
  );

  if (res.rows.length === 0) {
    return null;
  }

  const row = res.rows[0];

  // User must be active
  if (row.user_status !== "active") {
    await revokeSession(sessionId);
    return null;
  }

  // If a tenant is selected, tenant must be active
  if (row.tenant_id && row.tenant_status && row.tenant_status !== "active") {
    return null;
  }

  const isSuperAdmin = row.session_role === "PLATFORM_SUPER_ADMIN" && row.platform_admin;
  if (row.tenant_id && !isSuperAdmin && row.membership_status !== "active") {
    await revokeSession(sessionId);
    return null;
  }
  const roleId = isSuperAdmin ? "PLATFORM_SUPER_ADMIN" : row.membership_role || row.session_role;

  return {
    sessionId,
    expiresAt: new Date(row.expires_at),
    user: {
      userId: row.user_id,
      email: row.email,
      fullName: row.full_name,
      tenantId: row.tenant_id,
      tenantName: row.tenant_name,
      roleId,
      isSuperAdmin,
      mfaEnabled: row.mfa_enabled,
    },
  };
}

/**
 * Switch active tenant for an existing session (verifying membership)
 */
export async function switchSessionTenant(
  sessionId: string,
  targetTenantId: string
): Promise<SessionData | null> {
  const current = await getSession(sessionId);
  if (!current) return null;

  // Verify membership in target tenant
  const memRes = await adminPool.query(
    `SELECT role_id, status FROM tenant_memberships
     WHERE user_id = $1 AND tenant_id = $2 AND status = 'active'`,
    [current.user.userId, targetTenantId]
  );

  let newRole = current.user.roleId;

  if (current.user.isSuperAdmin) {
    // Platform admin can switch into any company retaining platform admin or acting company admin
    newRole = "PLATFORM_SUPER_ADMIN";
  } else {
    if (memRes.rows.length === 0) {
      throw new Error("Access denied: Not an active member of target company.");
    }
    newRole = memRes.rows[0].role_id;
  }

  await adminPool.query(
    `UPDATE sessions SET tenant_id = $1, role_id = $2 WHERE id = $3`,
    [targetTenantId, newRole, sessionDigest(sessionId)]
  );

  return await getSession(sessionId);
}

/**
 * Revoke a single session
 */
export async function revokeSession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  await adminPool.query(`DELETE FROM sessions WHERE id = $1`, [sessionDigest(sessionId)]);
}

/** Signs the person out everywhere except where they are now. Returns how many places that was. */
export async function revokeOtherSessions(userId: string, keepToken: string): Promise<number> {
  return (await adminPool.query(`DELETE FROM sessions WHERE user_id = $1 AND id <> $2`, [userId, sessionDigest(keepToken)])).rowCount || 0;
}

/**
 * Revoke all active sessions for a user (e.g. after password reset)
 */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await adminPool.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
}
