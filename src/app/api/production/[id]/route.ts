import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, isId, Refused } from "@/lib/api/handler";
import { productionRoom } from "@/lib/operations/production";

type Ctx = { params: Promise<{ id: string }> };
const entry = z.object({ date: z.string().date(), quantity: z.number().int().min(1).max(10_000_000), notes: z.string().trim().max(500).nullable().optional() }).strict();

export const PATCH = async (req: NextRequest, { params }: Ctx) => { const { id } = await params; return handle(req, ["production:log"], async (c, me) => {
  const v = await body(req, entry, "Enter a date and how many pieces were made.");
  const old = isId(id) && (await c.query("SELECT order_item_id,log_date::text date,quantity,$3::date>current_date future FROM production_logs WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [me.tenantId, id, v.date])).rows[0];
  if (!old) throw new Refused("This entry no longer exists.", 404);
  if (old.future) throw new Refused("The date is in the future.");
  const room = (await productionRoom(c, me.tenantId, old.order_item_id, id))!;
  if (v.quantity > room.room) throw new Refused(`This entry can be at most ${room.room} pieces.`, 409);
  await c.query("UPDATE production_logs SET log_date=$3,quantity=$4,notes=$5,updated_by=$6,updated_at=now() WHERE tenant_id=$1 AND id=$2", [me.tenantId, id, v.date, v.quantity, v.notes || null, me.userId]);
  return { body: { success: true }, audit: { action: "PRODUCTION_LOG_UPDATED", entityType: "production_log", entityId: id, changes: { ...v, before: { date: old.date, quantity: old.quantity } } } };
}, { needsOperations: true }); };

export const DELETE = async (req: NextRequest, { params }: Ctx) => { const { id } = await params; return handle(req, ["production:log"], async (c, me) => {
  const old = isId(id) && (await c.query("DELETE FROM production_logs WHERE tenant_id=$1 AND id=$2 RETURNING log_date::text date,quantity,notes", [me.tenantId, id])).rows[0];
  if (!old) throw new Refused("This entry no longer exists.", 404);
  return { body: { success: true }, audit: { action: "PRODUCTION_LOG_REMOVED", entityType: "production_log", entityId: id, changes: old } };
}, { needsOperations: true }); };
