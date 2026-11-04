import { adminPool } from "@/db";

export interface AuditEventParams {
  tenantId?: string | null;
  userId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  changes?: Record<string, unknown> | null;
  ipAddress?: string | null;
  correlationId?: string | null;
}

/**
 * Record an immutable audit log entry
 */
export async function recordAuditEvent(params: AuditEventParams): Promise<string> {
  const client = await adminPool.connect();
  try {
    await client.query("BEGIN;");

    if (params.tenantId) {
      await client.query("SELECT set_config('app.tenant_id', $1, true);", [params.tenantId]);
    } else {
      await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    }

    const res = await client.query(
      `INSERT INTO audit_logs (
         tenant_id, user_id, actor_role, action, entity_type, entity_id, changes, ip_address, correlation_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        params.tenantId || null,
        params.userId || null,
        params.actorRole || null,
        params.action,
        params.entityType,
        params.entityId || null,
        params.changes ? JSON.stringify(params.changes) : null,
        params.ipAddress || null,
        params.correlationId || null,
      ]
    );

    await client.query("COMMIT;");
    return res.rows[0].id;
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    try {
      await client.query(
        "SELECT set_config('app.tenant_id', '', false), set_config('app.is_super_admin', 'false', false);"
      );
    } catch {
      // ignore
    }
    client.release();
  }
}
