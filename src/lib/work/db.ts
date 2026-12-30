import type { PoolClient } from "pg";
import { z } from "zod";
import { Refused } from "@/lib/api/handler";
import { operationsReady } from "@/lib/operations/ready";
import { workReady } from "@/lib/work/ready";
import { adds, linePieces, type WorkPart, type WorkStep } from "@/lib/work/rules";

export const WORK_NOT_READY = "Types of work and product steps need the next database update. Ask your administrator.";
export async function needWork(client: PoolClient) { if (!(await workReady(client))) throw new Refused(WORK_NOT_READY, 409); }

export type PartRow = WorkPart & { order_item_id: string };
/** The parts of these order lines, with how many pieces each step has done and how many are outside. */
export async function loadParts(client: PoolClient, tenantId: string, lineIds: string[], lock = false): Promise<Map<string, PartRow[]>> {
  const found = new Map<string, PartRow[]>(); if (!lineIds.length) return found;
  // Locked in one order, so two people recording on the same line wait for each other instead of both counting the same pieces.
  const parts = (await client.query(`SELECT id,order_item_id,name,whole,steps,start_step FROM order_parts WHERE tenant_id=$1 AND order_item_id=ANY($2::uuid[]) ORDER BY order_item_id,whole,position,name${lock ? " FOR UPDATE" : ""}`, [tenantId, lineIds])).rows;
  const ids = parts.map((p) => p.id), sums = (await client.query("SELECT order_part_id id,step_index i,sum(quantity)::int n FROM work_moves WHERE tenant_id=$1 AND order_part_id=ANY($2::uuid[]) GROUP BY 1,2", [tenantId, ids])).rows;
  const outs = (await client.query(`SELECT o.order_part_id id,o.step_index i,sum(o.quantity-coalesce((SELECT sum(m.quantity) FROM work_moves m WHERE m.tenant_id=$1 AND m.outside_id=o.id),0))::int n FROM work_outside o WHERE o.tenant_id=$1 AND o.order_part_id=ANY($2::uuid[]) AND o.cancelled_at IS NULL GROUP BY 1,2`, [tenantId, ids])).rows;
  const byPart = new Map<string, PartRow>();
  for (const p of parts) { const row: PartRow = { id: p.id, order_item_id: p.order_item_id, name: p.name, whole: p.whole, steps: p.steps as WorkStep[], startStep: p.start_step, done: Array(p.steps.length).fill(0), out: Array(p.steps.length).fill(0) }; byPart.set(p.id, row); found.set(p.order_item_id, [...(found.get(p.order_item_id) || []), row]); }
  for (const s of sums) byPart.get(s.id)!.done[s.i] = s.n; for (const o of outs) byPart.get(o.id)!.out[o.i] = o.n;
  return found;
}

export const lineHasSteps = async (client: PoolClient, tenantId: string, lineId: string) => (await workReady(client)) && !!(await client.query("SELECT 1 FROM order_parts WHERE tenant_id=$1 AND order_item_id=$2 LIMIT 1", [tenantId, lineId])).rowCount;

/** Pieces of a line that have finished every step, or null when the line has no steps of its own. */
export async function piecesFinished(client: PoolClient, tenantId: string, lineId: string): Promise<number | null> {
  if (!(await lineHasSteps(client, tenantId, lineId))) return null;
  const ordered = (await client.query("SELECT ordered_quantity n FROM production_order_items WHERE tenant_id=$1 AND id=$2", [tenantId, lineId])).rows[0]?.n || 0;
  return linePieces((await loadParts(client, tenantId, [lineId])).get(lineId)!, ordered);
}

/** The fewest pieces an order line can be reduced to: whatever some step has already done or sent out. */
export async function mostWorked(client: PoolClient, tenantId: string, lineId: string): Promise<number> {
  if (!(await lineHasSteps(client, tenantId, lineId))) return 0;
  return Math.max(0, ...(await loadParts(client, tenantId, [lineId])).get(lineId)!.flatMap((p) => p.done.map((d, i) => d + p.out[i])));
}

/** Copies the product's steps onto new order lines, so later changes to the product never move work that is under way. Returns false when the product has none. */
export async function copySteps(client: PoolClient, tenantId: string, productId: string, lineIds: string[]): Promise<boolean> {
  const done = await client.query(`INSERT INTO order_parts (tenant_id,order_item_id,name,whole,position,steps,start_step)
    SELECT $1,line.id,p.name,p.whole,p.position,s.steps,p.start_step FROM product_parts p CROSS JOIN unnest($3::uuid[]) line(id)
    CROSS JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'grp',t.grp,'outside',t.outside,'checks',to_jsonb(t.checks)) ORDER BY u.n) steps FROM unnest(p.steps) WITH ORDINALITY u(id,n) JOIN work_types t ON t.id=u.id AND t.tenant_id=$1) s
    WHERE p.tenant_id=$1 AND p.product_id=$2 AND s.steps IS NOT NULL`, [tenantId, productId, lineIds]);
  return !!done.rowCount;
}
export const productHasSteps = async (client: PoolClient, tenantId: string, productId: string) => (await workReady(client)) && !!(await client.query("SELECT 1 FROM product_parts WHERE tenant_id=$1 AND product_id=$2 AND whole", [tenantId, productId])).rowCount;

const AUTO = "From the Work screen";
/** Daily production is filled in from finished pieces, so nobody counts the same pieces twice. */
export async function keepProduction(client: PoolClient, tenantId: string, userId: string, lineId: string, change: number) {
  if (!change || !(await operationsReady(client))) return;
  if (change > 0) { const today = await client.query("UPDATE production_logs SET quantity=quantity+$3,updated_by=$4,updated_at=now() WHERE id=(SELECT id FROM production_logs WHERE tenant_id=$1 AND order_item_id=$2 AND log_date=current_date AND notes=$5 LIMIT 1)", [tenantId, lineId, change, userId, AUTO]);
    if (!today.rowCount) await client.query("INSERT INTO production_logs(tenant_id,order_item_id,log_date,quantity,notes,created_by) VALUES($1,$2,current_date,$3,$4,$5)", [tenantId, lineId, change, AUTO, userId]); return; }
  let left = -change;
  for (const row of (await client.query("SELECT id,quantity FROM production_logs WHERE tenant_id=$1 AND order_item_id=$2 AND notes=$3 ORDER BY log_date DESC,created_at DESC FOR UPDATE", [tenantId, lineId, AUTO])).rows) {
    if (!left) break; const take = Math.min(left, row.quantity); left -= take;
    if (take === row.quantity) await client.query("DELETE FROM production_logs WHERE tenant_id=$1 AND id=$2", [tenantId, row.id]); else await client.query("UPDATE production_logs SET quantity=quantity-$3,updated_by=$4,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, row.id, take, userId]);
  }
}

export const partsInput = z.array(z.object({ name: z.string().trim().min(2).max(100), whole: z.boolean(), steps: z.array(z.string().uuid()).min(1).max(30), startStep: z.number().int().min(0).max(30) }).strict()).max(9);
/** Says what is wrong with a product's parts, or null. */
export function partsProblem(parts: z.infer<typeof partsInput>): string | null {
  if (parts.filter((p) => p.whole).length !== 1) return "Say how the whole product is finished.";
  if (new Set(parts.map((p) => p.name.toLowerCase())).size !== parts.length) return "Two parts have the same name.";
  const bad = parts.find((p) => p.startStep > p.steps.length - (p.whole ? 1 : 0)); return bad ? `${bad.name} must start at one of its own steps.` : null;
}
export { adds };
