import { uuidOrNull } from "@/lib/paging";

/**
 * One definition of every quality figure, used by the dashboard, reports, analytics and exports.
 *
 * - Only submitted or decided inspections count. Work in progress has no result yet.
 * - "Pieces inspected" counts each piece once, at its first inspection. Reinspections check the same piece again.
 * - First pass yield = good at first inspection / pieces inspected.
 * - Rework rate = sent for repair at first inspection / pieces inspected.
 * - Rejection rate = scrapped at first inspection or after a failed repair / pieces inspected.
 * - A result belongs to the day it was submitted, not the day the inspection was opened.
 */
const FINISHED = "('submitted','under_review','approved','rework_required','rejected','completed')";
export const finished = (i: string) => `${i}.status IN ${FINISHED}`;
export const resultDate = (i: string) => `coalesce(${i}.submitted_at,${i}.approved_at,${i}.created_at)`;

const first = (i: string, column: string) => `coalesce(sum(${i}.${column}) FILTER (WHERE NOT coalesce(${i}.is_reinspection,false)),0)::int`;
/** Columns for any grouped query over qc_inspections. */
export const quantities = (i: string) => `count(*)::int AS inspections_count,
  ${first(i, "inspected_quantity")} AS inspected_qty,
  ${first(i, "accepted_quantity")} AS first_pass_qty,
  coalesce(sum(${i}.accepted_quantity),0)::int AS accepted_qty,
  ${first(i, "rework_quantity")} AS rework_qty,
  coalesce(sum(${i}.rejected_quantity),0)::int AS rejected_qty`;

export type Quantities = { inspections_count: number; inspected_qty: number; first_pass_qty: number; accepted_qty: number; rework_qty: number; rejected_qty: number };

/** Percentage with one decimal, or null when there is nothing to measure. Null must be shown as "no data", never as 0%. */
export const rate = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export type ReportFilters = { from?: string | null; to?: string | null; stage?: string | null; customerId?: string | null; categoryId?: string | null; inspectorId?: string | null; defectCategory?: string | null };
export const readFilters = (p: URLSearchParams): ReportFilters => ({ from: p.get("from"), to: p.get("to"), stage: p.get("stage"),
  customerId: uuidOrNull(p.get("customerId")), categoryId: uuidOrNull(p.get("categoryId")), inspectorId: uuidOrNull(p.get("inspectorId")), defectCategory: p.get("defectCategory")?.slice(0, 200) || null });
/** Customer, category, inspector and defect. Written as lookups, so they work in any query over inspections. */
export function recordFilters(i: string, f: ReportFilters, params: unknown[]): string {
  let sql = ""; const add = (value: string | null | undefined, text: (n: string) => string) => { if (value) { params.push(value); sql += ` AND ${text(`$${params.length}`)}`; } };
  add(f.customerId, (n) => `EXISTS (SELECT 1 FROM production_orders fo WHERE fo.id = ${i}.order_id AND fo.tenant_id = ${i}.tenant_id AND fo.customer_id = ${n}::uuid)`);
  add(f.categoryId, (n) => `EXISTS (SELECT 1 FROM products fp WHERE fp.id = ${i}.product_id AND fp.tenant_id = ${i}.tenant_id AND fp.category_id = ${n}::uuid)`);
  add(f.inspectorId, (n) => `${i}.inspector_id = ${n}::uuid`);
  add(f.defectCategory, (n) => `EXISTS (SELECT 1 FROM qc_defects fd WHERE fd.inspection_id = ${i}.id AND fd.tenant_id = ${i}.tenant_id AND fd.defect_category = ${n})`);
  return sql;
}
/** Adds the shared filters to a query and its parameters. */
export function reportFilters(i: string, filters: ReportFilters, params: unknown[]): string {
  let sql = ` AND ${finished(i)}`;
  if (filters.from) { params.push(filters.from); sql += ` AND ${resultDate(i)} >= $${params.length}::timestamptz`; }
  if (filters.to) { params.push(filters.to); sql += ` AND ${resultDate(i)} <= $${params.length}::timestamptz`; }
  if (filters.stage && filters.stage !== "ALL") { params.push(filters.stage); sql += ` AND ${i}.stage = $${params.length}`; }
  return sql + recordFilters(i, filters, params);
}
export const STAGE_ORDER = (column: string) => `array_position(ARRAY['raw_material','component','white_goods','inline','midline','final'],${column}::text)`;
export const REWORK_CLOSED = "('closed','reinspection_passed','rejected')";
