import type { PoolClient } from "pg";

export class MemberError extends Error { constructor(message: string, readonly status: number) { super(message); } }
type NewMember = { email: string; fullName: string; phone?: string; roleId: string; floorIds?: string[]; passwordHash: () => Promise<string> };

/**
 * Adds one person to a company inside the caller's administrator transaction. Used by the team page and by the Excel import.
 * An account that already exists keeps its own name and password.
 */
export async function addMember(client: PoolClient, tenantId: string, { email, fullName, phone, roleId, floorIds, passwordHash }: NewMember, bySuperAdmin: boolean): Promise<string> {
  if (floorIds?.length) {
    const valid = await client.query(
      "SELECT id FROM factory_floors WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND status='active'",
      [tenantId, [...new Set(floorIds)]]
    );
    if (valid.rowCount !== new Set(floorIds).size) {
      throw new MemberError("Choose active floors in this company.", 400);
    }
  }

  // Check if user already exists
  let userId: string;
  const existingUser = await client.query(
    `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`,
    [email]
  );

  if (existingUser.rows.length > 0) {
    userId = existingUser.rows[0].id;
    if (!bySuperAdmin) {
      const superMem = await client.query(
        `SELECT 1 FROM tenant_memberships WHERE user_id = $1 AND role_id = 'PLATFORM_SUPER_ADMIN' AND status = 'active' LIMIT 1`,
        [userId]
      );
      if ((superMem.rowCount || 0) > 0) {
        throw new MemberError("Forbidden: Cannot attach a Platform Super Admin account.", 403);
      }
    }
  } else {
    const hash = await passwordHash();
    // Create user
    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, phone, status)
       VALUES (LOWER($1), $2, $3, $4, 'active')
       RETURNING id`,
      [email, hash, fullName, phone || null]
    );
    userId = userRes.rows[0].id;
  }

  // Check existing membership in this company
  const existingMem = await client.query(
    `SELECT id, status FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2`,
    [tenantId, userId]
  );

  if (existingMem.rows.length > 0) {
    if (existingMem.rows[0].status === "active") {
      throw new MemberError("User is already an active member of this company.", 409);
    } else {
      // Reactivate membership
      await client.query(
        `UPDATE tenant_memberships SET role_id = $1, status = 'active', updated_at = NOW()
         WHERE tenant_id = $2 AND user_id = $3`,
        [roleId, tenantId, userId]
      );
    }
  } else {
    // Create membership
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, $3, 'active')`,
      [tenantId, userId, roleId]
    );
  }

  // Assign factory floors if provided
  if (floorIds && floorIds.length > 0) {
    for (const floorId of floorIds) {
      await client.query(
        `INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, user_id, floor_id) DO NOTHING`,
        [tenantId, userId, floorId]
      );
    }
  }
  return userId;
}
