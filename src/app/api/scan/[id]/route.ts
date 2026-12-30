import { NextRequest } from "next/server";
import { handle, isId, Refused } from "@/lib/api/handler";
import { nextStep, stageLabels } from "@/lib/manufacturing";
import { orderStopped } from "@/lib/orders/status";
import { orderLabel } from "@/lib/orders/status-labels";
import { loggedPieces } from "@/lib/operations/production";
import { loadLineProcess } from "@/lib/qc/line-process-db";

const BOARD = { materials: "/manufacturing", inline: "/qc/inline", midline: "/workspace/midline_qc", final: "/workspace/final_qc" } as const;
/** What a scanned lot label shows: where the lot is, and the one thing to do next. */
export const GET = async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => { const { id } = await params; return handle(req, ["orders:read"], async (c, me) => {
  const l = isId(id) && (await c.query(`SELECT i.id,i.order_id,i.product_id,i.batch_number,i.ordered_quantity,i.final_qc_cleared_quantity cleared,i.dispatched_quantity sent,o.order_number,o.status,p.name product_name,p.sku FROM production_order_items i JOIN production_orders o ON o.id=i.order_id AND o.tenant_id=i.tenant_id JOIN products p ON p.id=i.product_id AND p.tenant_id=i.tenant_id WHERE i.tenant_id=$1 AND i.id=$2`, [me.tenantId, id])).rows[0];
  if (!l) throw new Refused("This label does not belong to your company, or the lot no longer exists.", 404);
  const line = await loadLineProcess(c, me.tenantId, id), plan = (await c.query("SELECT id,steps FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=$2", [me.tenantId, id])).rows[0];
  const events = plan ? (await c.query("SELECT step_index,outcome FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2 ORDER BY recorded_at,id", [me.tenantId, plan.id])).rows : [], step = plan ? plan.steps[nextStep(events, plan.steps)] : null;
  const stopped = orderStopped({ order_number: l.order_number, status: l.status }), search = encodeURIComponent(line.current === "final" || !l.batch_number ? l.order_number : `${l.order_number} ${l.batch_number}`);
  const open = line.current === "inline" ? line.inline.openReinspectionId || (["inspecting", "awaiting_decision"].includes(line.inline.status) ? line.inline.inspectionId : null) : line.current === "midline" ? line.midline.openReinspectionId || (["inspecting", "awaiting_decision"].includes(line.midline.status) ? line.midline.inspectionId : null) : null;
  const routeFirst = step && !["inline", "midline", "final"].includes(step);
  const repair = line.current === "inline" || line.current === "midline" ? line[line.current].openRework[0] : null;
  const next = stopped ? null : l.sent >= l.ordered_quantity ? null : open ? { label: "Open the inspection", href: `/qc/inspection/${open}` } : repair ? { label: `Open repair ${repair.number}`, href: `/workspace/rework?reworkId=${repair.id}` } : routeFirst ? { label: `Record: ${stageLabels[step] || step}`, href: `/manufacturing?${new URLSearchParams({ planId: plan.id, search: l.order_number })}` } : { label: { materials: "Record materials", inline: "Go to Inline QC", midline: "Go to Midline QC", final: "Go to Final QC" }[line.current], href: `${BOARD[line.current]}?q=${search}` };
  return { body: { lot: { ...l, statusLabel: orderLabel(l.status), made: await loggedPieces(c, me.tenantId, id) }, stopped, next, inline: line.inline.status, midline: line.midline.status, step: step ? stageLabels[step] || step : null } };
}); };
