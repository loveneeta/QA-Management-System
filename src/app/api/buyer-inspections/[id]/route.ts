import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, isId, Refused } from "@/lib/api/handler";

const change = z.object({ plannedOn: z.string().date().nullable().optional(), inspectedOn: z.string().date().nullable().optional(), inspector: z.string().trim().min(2).max(150), agency: z.string().trim().max(150).nullable().optional(), result: z.enum(["pending", "passed", "failed", "waived"]), reportNo: z.string().trim().max(100).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() }).strict();

export const PATCH = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => { const { id } = await params; return handle(req, ["buyer:manage"], async (c, me) => {
  const v = await body(req, change, "Check the inspector's name, the dates and the result.");
  if (["passed", "failed"].includes(v.result) && !v.inspectedOn) throw new Refused("Enter the date the buyer inspected.");
  if (["failed", "waived"].includes(v.result) && (v.notes?.length || 0) < 5) throw new Refused(v.result === "failed" ? "Write what the buyer found." : "Write who agreed to skip the inspection.");
  const old = isId(id) && (await c.query("SELECT b.result,o.order_number FROM buyer_inspections b JOIN production_orders o ON o.id=b.order_id WHERE b.tenant_id=$1 AND b.id=$2 FOR UPDATE OF b", [me.tenantId, id])).rows[0];
  if (!old) throw new Refused("Buyer inspection not found.", 404);
  await c.query("UPDATE buyer_inspections SET planned_on=$3,inspected_on=$4,inspector=$5,agency=$6,result=$7,report_no=$8,notes=$9,updated_by=$10,updated_at=now() WHERE tenant_id=$1 AND id=$2", [me.tenantId, id, v.plannedOn || null, v.inspectedOn || null, v.inspector, v.agency || null, v.result, v.reportNo || null, v.notes || null, me.userId]);
  return { body: { success: true }, audit: { action: "BUYER_INSPECTION_UPDATED", entityType: "buyer_inspection", entityId: id, changes: { orderNumber: old.order_number, before: old.result, ...v } } };
}, { needsOperations: true }); };
