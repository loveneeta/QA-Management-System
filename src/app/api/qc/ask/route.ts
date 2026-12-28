import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, Refused } from "@/lib/api/handler";
import { tell } from "@/lib/notify";
import { orderStopped } from "@/lib/orders/status";
import { loadLineProcess } from "@/lib/qc/line-process-db";

const input = z.object({ orderItemId: z.string().uuid(), stage: z.enum(["inline", "midline", "final"]) }).strict();
const NAME = { inline: "Inline QC", midline: "Midline QC", final: "Final QC" } as const;

/** Production tells the QA managers that a line is ready to be checked. Asking twice on one day sends one notice. */
export const POST = (req: NextRequest) => handle(req, ["production:log", "orders:manage"], async (c, me) => {
  const v = await body(req, input, "Choose an order line.");
  const l = (await c.query("SELECT i.order_id,i.batch_number,o.order_number,o.status,p.name,current_date::text today FROM production_order_items i JOIN production_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id WHERE i.tenant_id=$1 AND i.id=$2", [me.tenantId, v.orderItemId])).rows[0];
  if (!l) throw new Refused("Order line not found.", 404);
  const held = orderStopped(l) || (await loadLineProcess(c, me.tenantId, v.orderItemId)).blocked[v.stage]; if (held) throw new Refused(held, 409);
  await tell(c, me.tenantId, me.userId, { roles: ["QA_MANAGER"] }, `${l.name}, ${l.order_number}${l.batch_number ? ` ${l.batch_number}` : ""}, is ready for ${NAME[v.stage]}. Please assign an inspector.`, { type: "order", id: l.order_id }, `ask:${v.stage}:${v.orderItemId}:${l.today}`);
  return { body: { success: true }, audit: { action: "INSPECTION_REQUESTED", entityType: "production_order_item", entityId: v.orderItemId, changes: { stage: v.stage } } };
});
