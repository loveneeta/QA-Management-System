import type { PoolClient } from "pg";

export async function isoReady(c: PoolClient): Promise<boolean> {
  return (await c.query("SELECT to_regclass('public.customer_feedback') IS NOT NULL ok")).rows[0].ok === true;
}
/** A supplier marked as blocked gets no new work. A supplier nobody has decided on yet is still allowed. */
export async function refuseBlockedSupplier(c: PoolClient, tenantId: string, supplierId: string | null | undefined): Promise<string | null> {
  if (!supplierId || !(await isoReady(c))) return null;
  const last = (await c.query("SELECT q.status,s.name FROM supplier_qualifications q JOIN manufacturing_suppliers s ON s.id=q.supplier_id WHERE q.tenant_id=$1 AND q.supplier_id=$2 ORDER BY q.reviewed_at DESC LIMIT 1", [tenantId, supplierId])).rows[0];
  return last?.status === "blocked" ? `${last.name} is a blocked supplier. Choose another, or approve them again under ISO 9001.` : null;
}
