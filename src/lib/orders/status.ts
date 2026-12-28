import type { PoolClient } from "pg";

/** Finished or stopped orders take no more work. */
export const ENDED = ["completed", "cancelled"];
/** Why no work may be recorded on this order now, or null. */
export function orderStopped(order: { order_number: string; status: string }): string | null {
  return order.status === "draft" ? `Order ${order.order_number} is still a draft.` : order.status === "on_hold" ? `Order ${order.order_number} is on hold.`
    : ENDED.includes(order.status) ? `Order ${order.order_number} is ${order.status}.` : null;
}

/** Where the order really is, worked out from its lines rather than chosen by anyone. */
export async function deriveOrderStatus(client: PoolClient, tenantId: string, orderId: string): Promise<string> {
  const i = (await client.query(`SELECT bool_or(status='pending_inline_qc') waiting,bool_or(dispatched_quantity>0) shipped,bool_and(dispatched_quantity>=ordered_quantity) done,
    bool_and(final_qc_cleared_quantity>=ordered_quantity) cleared FROM production_order_items WHERE tenant_id=$1 AND order_id=$2`, [tenantId, orderId])).rows[0];
  return i.done ? "completed" : i.shipped ? "partially_dispatched" : i.cleared ? "ready_for_dispatch" : i.waiting ? "pending_inline_qc" : "in_production";
}
