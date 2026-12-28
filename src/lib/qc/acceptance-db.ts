import type { PoolClient } from "pg";
import { failedPiecesOf, judgeSample, samplingOptions, type AcceptancePlan, type SampleResult } from "@/lib/qc/acceptance";
import { unclearedQuantity } from "@/lib/qc/line-process-db";

/** The dispatch rule in the database must know about samples first (scripts/migrate_sampling.ts). Until then this is off. */
export async function acceptanceReady(client: PoolClient): Promise<boolean> {
  return !!(await client.query("SELECT 1 FROM pg_proc WHERE proname='enforce_final_qc_dispatch_eligibility' AND prosrc LIKE '%acceptance%'")).rowCount;
}

export async function acceptanceState(client: PoolClient, tenantId: string, orderItemId: string) {
  const lotSize = Math.max(0, await unclearedQuantity(client, tenantId, orderItemId));
  const failures = (await client.query(`SELECT count(*)::int n FROM qc_inspections WHERE tenant_id=$1 AND order_item_id=$2 AND stage='final' AND NOT is_reinspection
    AND quality_requirements ? 'acceptance' AND status IN ('rework_required','rejected')`, [tenantId, orderItemId])).rows[0].n as number;
  return { lotSize, failures, ...samplingOptions(lotSize, failures) };
}

export async function sampleResult(client: PoolClient, tenantId: string, inspectionId: string, plan: AcceptancePlan): Promise<SampleResult> {
  const defects = (await client.query("SELECT piece_number,severity FROM qc_defects WHERE tenant_id=$1 AND inspection_id=$2", [tenantId, inspectionId])).rows;
  const items = (await client.query("SELECT DISTINCT piece_number,result FROM qc_inspection_items WHERE tenant_id=$1 AND inspection_id=$2 AND result='fail'", [tenantId, inspectionId])).rows;
  return judgeSample(plan, defects, failedPiecesOf(items));
}
