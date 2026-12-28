import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { finished, quantities, rate, readFilters, reportFilters, REWORK_CLOSED, STAGE_ORDER, type Quantities } from "@/lib/reports/metrics";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // Permission check: reports:view_all or reports:read_all or Super Admin
  const canViewReports =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "reports:view_all") ||
    hasPermission(session.user.roleId, "reports:read_all");

  if (!canViewReports) {
    return NextResponse.json(
      { error: "Forbidden: You lack permissions to view executive reports." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const filters = readFilters(searchParams);
  if ([filters.from, filters.to].some((d) => d && Number.isNaN(Date.parse(d)))) {
    return NextResponse.json({ error: "Choose a valid date range." }, { status: 400 });
  }

  try {
    const data = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const tenantId = session.user.tenantId;

        // 1. Production Orders Summary
        const poRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_orders,
             COUNT(CASE WHEN status = 'pending_inline_qc' THEN 1 END)::int AS pending_inline,
             COUNT(CASE WHEN status = 'in_production' THEN 1 END)::int AS in_production,
             COUNT(CASE WHEN status = 'ready_for_dispatch' THEN 1 END)::int AS ready_for_dispatch,
             COUNT(CASE WHEN status = 'partially_dispatched' THEN 1 END)::int AS partially_dispatched,
             COUNT(CASE WHEN status = 'completed' THEN 1 END)::int AS completed,
             COUNT(CASE WHEN status = 'on_hold' THEN 1 END)::int AS on_hold,
             COUNT(CASE WHEN status = 'cancelled' THEN 1 END)::int AS cancelled
           FROM production_orders
           WHERE tenant_id = $1`,
          [tenantId]
        );
        const orderSummary = poRes.rows[0];

        // Every inspection figure below uses the same filters and the same definitions.
        const inspParams: unknown[] = [tenantId];
        const where = `WHERE qi.tenant_id = $1${reportFilters("qi", filters, inspParams)}`;
        const defectJoin = "qc_defects qd JOIN qc_inspections qi ON qi.id = qd.inspection_id AND qi.tenant_id = qd.tenant_id";

        const totals: Quantities & Record<string, number> = (await client.query(
          `SELECT ${quantities("qi")},
             count(*) FILTER (WHERE qi.status = 'approved')::int AS approved_count,
             count(*) FILTER (WHERE qi.status = 'rejected')::int AS rejected_count,
             count(*) FILTER (WHERE qi.status = 'rework_required')::int AS rework_required_count,
             count(*) FILTER (WHERE qi.status IN ('submitted','under_review','completed'))::int AS awaiting_decision_count,
             count(*) FILTER (WHERE qi.is_reinspection)::int AS reinspection_count
           FROM qc_inspections qi ${where}`, inspParams)).rows[0];
        // Unfinished work is reported on its own, so it never lowers a rate.
        const unfinished = (await client.query(
          `SELECT count(*)::int AS n FROM qc_inspections qi WHERE qi.tenant_id = $1 AND NOT ${finished("qi")}`, [tenantId])).rows[0].n;
        const totalDefects = (await client.query(`SELECT count(*)::int AS n FROM ${defectJoin} ${where}`, inspParams)).rows[0].n;

        // From starting the work to submitting it. Older inspections have no start time, so their creation counts as the start.
        const inspectionHours = (await client.query(`SELECT avg(extract(epoch FROM qi.submitted_at - coalesce((to_jsonb(qi)->>'started_at')::timestamptz, qi.created_at)))::float/3600 AS h, count(*)::int AS n
          FROM qc_inspections qi ${where} AND qi.submitted_at IS NOT NULL`, inspParams)).rows[0];
        const repairHours = (await client.query(`SELECT avg(extract(epoch FROM r.completed_at - r.created_at))::float/3600 AS h, count(*)::int AS n
          FROM rework_orders r JOIN qc_inspections qi ON qi.id = r.original_inspection_id AND qi.tenant_id = r.tenant_id ${where} AND r.completed_at IS NOT NULL`, inspParams)).rows[0];

        // 4. Rework & Rejection Case Tracking
        const rwRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_rework_orders,
             count(*) FILTER (WHERE rework_status NOT IN ${REWORK_CLOSED})::int AS open_cases,
             count(*) FILTER (WHERE rework_status NOT IN ${REWORK_CLOSED} AND target_completion_date < now())::int AS overdue_cases,
             count(*) FILTER (WHERE rework_status IN ${REWORK_CLOSED})::int AS completed_cases
           FROM rework_orders
           WHERE tenant_id = $1`,
          [tenantId]
        );
        const reworkCases = rwRes.rows[0];

        const rejRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_rejections,
             COALESCE(SUM(quantity), 0)::int AS total_rejected_units,
             COUNT(CASE WHEN disposition_status = 'pending_disposition' THEN 1 END)::int AS pending_disposition
           FROM qc_rejections
           WHERE tenant_id = $1`,
          [tenantId]
        );
        const rejectionSummary = rejRes.rows[0];

        // 5. Dispatch Clearance & Shipment Fulfillment
        const clRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_clearances,
             COALESCE(SUM(cleared_quantity), 0)::int AS total_cleared_qty,
             COALESCE(SUM(dispatched_quantity), 0)::int AS total_dispatched_qty,
             COALESCE(SUM(cleared_quantity - dispatched_quantity), 0)::int AS remaining_dispatch_qty
           FROM qc_dispatch_clearances
           WHERE tenant_id = $1 AND status <> 'revoked'`,
          [tenantId]
        );
        const dispatchSummary = clRes.rows[0];

        const stageRows: (Quantities & { stage: string })[] = (await client.query(
          `SELECT qi.stage, ${quantities("qi")} FROM qc_inspections qi ${where} GROUP BY qi.stage ORDER BY ${STAGE_ORDER("qi.stage")}`, inspParams)).rows;
        const stageMetrics = stageRows.map((s) => ({
          stage: s.stage, inspectionsCount: s.inspections_count, inspectedQty: s.inspected_qty, acceptedQty: s.accepted_qty,
          reworkQty: s.rework_qty, rejectedQty: s.rejected_qty,
          fpy: rate(s.first_pass_qty, s.inspected_qty), reworkRate: rate(s.rework_qty, s.inspected_qty), rejectionRate: rate(s.rejected_qty, s.inspected_qty),
        }));

        const topDefectCategories = (await client.query(
          `SELECT qd.defect_category, count(*)::int AS count,
             count(*) FILTER (WHERE qd.severity = 'critical')::int AS critical_count,
             count(*) FILTER (WHERE qd.severity = 'major')::int AS major_count,
             count(*) FILTER (WHERE qd.severity = 'minor')::int AS minor_count,
             count(*) FILTER (WHERE qd.action_recommended = 'rework')::int AS rework_count,
             count(*) FILTER (WHERE qd.action_recommended = 'scrap_reject')::int AS scrap_count
           FROM ${defectJoin} ${where} GROUP BY qd.defect_category ORDER BY count DESC, qd.defect_category LIMIT 8`, inspParams)).rows;

        // Defects are counted separately: joining them first would repeat an inspection's pieces once per defect.
        const productPerformance = (await client.query(
          `WITH checked AS (SELECT qi.product_id, ${quantities("qi")} FROM qc_inspections qi ${where} GROUP BY qi.product_id),
                found AS (SELECT qi.product_id, count(*)::int AS defects_count FROM ${defectJoin} ${where} GROUP BY qi.product_id)
           SELECT p.id, p.name AS product_name, p.sku, checked.*, coalesce(found.defects_count, 0) AS defects_count
           FROM checked JOIN products p ON p.id = checked.product_id AND p.tenant_id = $1 LEFT JOIN found ON found.product_id = p.id
           ORDER BY defects_count DESC, p.sku LIMIT 10`, inspParams)).rows.map((p) => ({
          id: p.id, product_name: p.product_name, sku: p.sku, inspections_count: p.inspections_count, total_inspected_qty: p.inspected_qty,
          total_accepted_qty: p.accepted_qty, defects_count: p.defects_count, fpy: rate(p.first_pass_qty, p.inspected_qty),
          defectsPer100: rate(p.defects_count, p.inspected_qty) }));

        const inspectorPerformance = (await client.query(
          `SELECT u.id, u.full_name, u.email, coalesce(sum(qi.inspected_quantity),0)::int AS checked, ${quantities("qi")}
           FROM qc_inspections qi JOIN users u ON u.id = qi.inspector_id ${where}
           GROUP BY u.id, u.full_name, u.email ORDER BY inspections_count DESC, u.full_name`, inspParams)).rows.map((r) => ({
          id: r.id, fullName: r.full_name, email: r.email, inspectionsCompleted: r.inspections_count,
          // Workload includes reinspections; the rates do not.
          totalPiecesInspected: r.checked, passRate: rate(r.first_pass_qty, r.inspected_qty), reworkRate: rate(r.rework_qty, r.inspected_qty) }));

        // 10. Recent Inspections Timeline
        const recentInspRes = await client.query(
          `SELECT 
             qi.id, qi.inspection_number, qi.stage, qi.status,
             qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
             qi.created_at,
             po.order_number,
             p.name AS product_name, p.sku,
             u.full_name AS inspector_name
           FROM qc_inspections qi
           JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
           JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
           JOIN users u ON u.id = qi.inspector_id
           WHERE qi.tenant_id = $1
           ORDER BY qi.created_at DESC
           LIMIT 10`,
          [tenantId]
        );

        return {
          kpis: {
            orders: orderSummary,
            inspections: {
              ...totals,
              total_inspections: totals.inspections_count,
              total_inspected_qty: totals.inspected_qty,
              total_accepted_qty: totals.accepted_qty,
              total_rework_qty: totals.rework_qty,
              total_rejected_qty: totals.rejected_qty,
              first_pass_inspected_qty: totals.inspected_qty,
              first_pass_accepted_qty: totals.first_pass_qty,
              in_progress_count: unfinished,
            },
            rates: {
              firstPassYield: rate(totals.first_pass_qty, totals.inspected_qty),
              reworkRate: rate(totals.rework_qty, totals.inspected_qty),
              rejectionRate: rate(totals.rejected_qty, totals.inspected_qty),
              defectRate: rate(totalDefects, totals.inspected_qty),
              totalDefects,
            },
            times: { inspectionHours: inspectionHours.n ? inspectionHours.h : null, inspections: inspectionHours.n, repairHours: repairHours.n ? repairHours.h : null, repairs: repairHours.n },
            rework: reworkCases,
            rejections: rejectionSummary,
            dispatch: dispatchSummary,
          },
          stageMetrics,
          topDefectCategories,
          productPerformance,
          inspectorPerformance,
          recentInspections: recentInspRes.rows,
        };
      }
    );

    return NextResponse.json({ success: true, ...data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: any) {
    console.error("GET /api/reports/dashboard error:", error);
    return NextResponse.json(
      { error: "The report could not be loaded." },
      { status: 500 }
    );
  }
}
