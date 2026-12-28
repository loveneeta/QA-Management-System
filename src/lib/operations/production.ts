import type { PoolClient } from "pg";
import { operationsReady } from "@/lib/operations/ready";

/** Pieces made on a line according to the daily log, or null when nobody has logged any. */
export async function loggedPieces(client: PoolClient, tenantId: string, orderItemId: string): Promise<number | null> {
  if (!(await operationsReady(client))) return null;
  const r = (await client.query("SELECT sum(quantity)::int n FROM production_logs WHERE tenant_id=$1 AND order_item_id=$2", [tenantId, orderItemId])).rows[0].n;
  return r === null ? null : Number(r);
}
/** Scrapped pieces are made again, so a line can log that many more than were ordered. */
export async function productionRoom(client: PoolClient, tenantId: string, orderItemId: string, exceptLog?: string) {
  const r = (await client.query(`SELECT i.ordered_quantity ordered,coalesce((SELECT sum(quantity) FROM production_logs l WHERE l.tenant_id=$1 AND l.order_item_id=i.id AND ($3::uuid IS NULL OR l.id<>$3)),0)::int made,
    coalesce((SELECT sum(quantity) FROM qc_rejections x WHERE x.tenant_id=$1 AND x.order_item_id=i.id),0)::int scrapped FROM production_order_items i WHERE i.tenant_id=$1 AND i.id=$2 FOR UPDATE OF i`, [tenantId, orderItemId, exceptLog || null])).rows[0];
  return r ? { ordered: r.ordered as number, made: r.made as number, room: Math.max(0, r.ordered + r.scrapped - r.made) } : null;
}
