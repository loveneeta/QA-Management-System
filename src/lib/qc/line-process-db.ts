import type { PoolClient } from "pg";
import { evaluateLine, type LineInput, type LineProcess } from "@/lib/qc/line-process";

/** Load and evaluate the gates for several order lines at once. */
export async function loadLineProcesses(client: PoolClient, tenantId: string, orderItemIds: string[]): Promise<Map<string, LineProcess>> {
  const result = new Map<string, LineProcess>();
  if (!orderItemIds.length) return result;
  const rows = async (sql: string) => (await client.query(sql, [tenantId, orderItemIds])).rows;
  const items = await rows("SELECT id,product_id,ordered_quantity FROM production_order_items WHERE tenant_id=$1 AND id=ANY($2::uuid[])");
  const inspections = await rows(`SELECT id,order_item_id,stage,inspection_number,status,coalesce(is_reinspection,false) is_reinspection,drawing_id,
      inspected_quantity,accepted_quantity,rework_quantity,rejected_quantity,production_progress_pct,created_at
    FROM qc_inspections WHERE tenant_id=$1 AND order_item_id=ANY($2::uuid[]) AND stage IN ('inline','midline')`);
  const rework = await rows(`SELECT r.id,r.order_item_id,r.rework_number,r.rework_status,r.original_inspection_id
    FROM rework_orders r JOIN qc_inspections i ON i.id=r.original_inspection_id AND i.tenant_id=r.tenant_id
    WHERE r.tenant_id=$1 AND r.order_item_id=ANY($2::uuid[]) AND i.stage IN ('inline','midline') ORDER BY r.created_at`);
  const findings = await rows(`SELECT i.order_item_id,d.defect_code,d.description,d.inspection_id
    FROM qc_defects d JOIN qc_inspections i ON i.id=d.inspection_id AND i.tenant_id=d.tenant_id
    WHERE d.tenant_id=$1 AND i.order_item_id=ANY($2::uuid[]) AND i.stage='inline'
      AND i.status IN ('submitted','under_review','approved','rework_required','rejected') ORDER BY d.created_at DESC`);
  const plans = await rows("SELECT id,order_item_id,sourcing,steps FROM manufacturing_plans WHERE tenant_id=$1 AND order_item_id=ANY($2::uuid[])");
  const events = await rows(`SELECT e.plan_id,e.step_index,e.outcome FROM manufacturing_events e JOIN manufacturing_plans p ON p.id=e.plan_id AND p.tenant_id=e.tenant_id
    WHERE e.tenant_id=$1 AND p.order_item_id=ANY($2::uuid[]) ORDER BY e.recorded_at,e.id`);
  const drawings = await rows(`SELECT DISTINCT ON (d.product_id) d.product_id,d.id,d.drawing_number,d.version FROM product_drawings d
    WHERE d.tenant_id=$1 AND d.is_current AND d.product_id IN (SELECT product_id FROM production_order_items WHERE tenant_id=$1 AND id=ANY($2::uuid[]))
    ORDER BY d.product_id,d.created_at DESC`);

  for (const item of items) {
    const mine = <T extends { order_item_id: string }>(list: T[]) => list.filter((row) => row.order_item_id === item.id);
    const plan = plans.find((p) => p.order_item_id === item.id);
    result.set(item.id, evaluateLine({
      orderedQuantity: item.ordered_quantity,
      route: plan ? { sourcing: plan.sourcing, steps: plan.steps, events: events.filter((e) => e.plan_id === plan.id) } : null,
      currentDrawing: drawings.find((d) => d.product_id === item.product_id) || null,
      inspections: mine(inspections) as unknown as LineInput["inspections"],
      rework: mine(rework) as unknown as LineInput["rework"],
      findings: mine(findings) as unknown as LineInput["findings"],
    }));
  }
  return result;
}

export async function loadLineProcess(client: PoolClient, tenantId: string, orderItemId: string): Promise<LineProcess> {
  const line = (await loadLineProcesses(client, tenantId, [orderItemId])).get(orderItemId);
  if (!line) throw new Error("Order line not found.");
  return line;
}

/** Pieces of a line that Final QC may still take: ordered, minus cleared, minus those in an open final check or final repair. An open sample holds its whole lot. */
export async function unclearedQuantity(client: PoolClient, tenantId: string, orderItemId: string): Promise<number> {
  const row = (await client.query(
    `SELECT oi.ordered_quantity - oi.final_qc_cleared_quantity
       - coalesce((SELECT sum(coalesce((i.quality_requirements->'acceptance'->>'lotSize')::int,i.inspected_quantity)) FROM qc_inspections i WHERE i.tenant_id=$1 AND i.order_item_id=oi.id AND i.stage='final'
           AND NOT coalesce(i.is_reinspection,false) AND i.status IN ('draft','assigned','in_progress','submitted','under_review','completed')),0)
       - coalesce((SELECT sum(r.affected_quantity) FROM rework_orders r JOIN qc_inspections i ON i.id=r.original_inspection_id AND i.tenant_id=r.tenant_id
           WHERE r.tenant_id=$1 AND r.order_item_id=oi.id AND i.stage='final' AND r.rework_status NOT IN ('closed','reinspection_passed','rejected')),0) AS left_over
     FROM production_order_items oi WHERE oi.tenant_id=$1 AND oi.id=$2`, [tenantId, orderItemId])).rows[0];
  return Number(row?.left_over ?? 0);
}
