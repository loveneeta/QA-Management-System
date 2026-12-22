import type { PoolClient } from "pg";

// Serialize number allocation within a tenant until the surrounding transaction commits.
export async function lockNumberSequence(client: PoolClient, tenantId: string, series: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [tenantId+":"+series]);
}
