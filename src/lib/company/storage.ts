import type { PoolClient } from "pg";

/** Bytes of photo storage a company has used and may use. Counts the original photos, which are the ones kept for good. */
export async function storageUse(client: PoolClient, tenantId: string): Promise<{ used: number; allowed: number }> {
  const r = (await client.query(`SELECT c.storage_allocation_mb::float*1048576 allowed,(SELECT coalesce(sum(file_size_bytes),0)::float FROM qc_evidence WHERE tenant_id=$1) used FROM companies c WHERE c.id=$1`, [tenantId])).rows[0];
  return { used: Number(r?.used || 0), allowed: Number(r?.allowed || 0) };
}
export async function storageLeft(client: PoolClient, tenantId: string): Promise<number | null> {
  const { used, allowed } = await storageUse(client, tenantId); return allowed > 0 ? allowed - used : null;
}
