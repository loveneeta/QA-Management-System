import type { PoolClient } from "pg";

/** Roles that may carry out an inspection. */
export const INSPECTOR_ROLES = ["QA_INSPECTOR", "QA_MANAGER"];
export async function activeInspector(client: PoolClient, tenantId: string, userId: string): Promise<{ id: string; full_name: string } | null> {
  return (await client.query("SELECT u.id,u.full_name FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.status='active' AND u.status='active' AND m.role_id=ANY($3::text[])", [tenantId, userId, INSPECTOR_ROLES])).rows[0] || null;
}
