import type { PoolClient } from "pg";
import { nextStep } from "@/lib/manufacturing";
import { loadLineProcess } from "@/lib/qc/line-process-db";

type Gate = "inline" | "midline" | "final";
/**
 * Inline, Midline and Final are route steps that an approved inspection already proves, so nobody records them twice.
 * Call this after a decision or a step: it closes each of those steps that is next and has passed.
 */
export async function advanceRoute(client: PoolClient, tenantId: string, orderItemId: string, userId: string): Promise<string[]> {
  const plan = (await client.query("SELECT id,steps FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=$2 FOR UPDATE", [tenantId, orderItemId])).rows[0] as { id: string; steps: string[] } | undefined;
  if (!plan) return [];
  const closed: string[] = [];
  for (;;) {
    const events = (await client.query("SELECT step_index,outcome FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2 ORDER BY recorded_at,id", [tenantId, plan.id])).rows;
    const index = nextStep(events, plan.steps), step = plan.steps[index];
    if (!["inline", "midline", "final"].includes(step)) return closed;
    // A step that someone recorded as failed is reopened by a person, with its cause and correction.
    if (events.filter((e) => e.step_index === index).at(-1)?.outcome === "fail") return closed;
    let inspection: { id: string; number: string } | null = null;
    if (step === "final") {
      const row = (await client.query("SELECT id,inspection_number FROM qc_inspections WHERE tenant_id=$1 AND order_item_id=$2 AND stage='final' AND status='approved' ORDER BY approved_at DESC LIMIT 1", [tenantId, orderItemId])).rows[0];
      if (row) inspection = { id: row.id, number: row.inspection_number };
    } else {
      const gate = (await loadLineProcess(client, tenantId, orderItemId))[step as "inline" | "midline"];
      if (gate.status === "passed" && !gate.drawingChanged) inspection = { id: gate.inspectionId!, number: gate.inspectionNumber! };
    }
    if (!inspection) return closed;
    // clock_timestamp, because several steps can close in one transaction and must keep their order.
    await client.query(`INSERT INTO manufacturing_events (tenant_id,plan_id,step_index,outcome,notes,inspection_id,recorded_by,checklist,recorded_at) VALUES ($1,$2,$3,'pass',$4,$5,$6,$7::jsonb,clock_timestamp())`,
      [tenantId, plan.id, index, `Closed by approved inspection ${inspection.number}.`, inspection.id, userId, JSON.stringify({ reference: inspection.number, items: [], automatic: true })]);
    closed.push(step as Gate);
  }
}

/** True while this line still has a packing check ahead of it, so Final QC must not vouch for packing yet. */
export async function packingAhead(client: PoolClient, tenantId: string, orderItemId: string): Promise<boolean> {
  const plan = (await client.query("SELECT id,steps FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=$2", [tenantId, orderItemId])).rows[0] as { id: string; steps: string[] } | undefined;
  if (!plan?.steps.includes("packing")) return false;
  const events = (await client.query("SELECT step_index,outcome FROM manufacturing_events WHERE tenant_id=$1 AND plan_id=$2 ORDER BY recorded_at,id", [tenantId, plan.id])).rows;
  return nextStep(events, plan.steps) <= plan.steps.indexOf("packing");
}
