import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";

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
  const fromDate = searchParams.get("from");
  const toDate = searchParams.get("to");
  const stageFilter = searchParams.get("stage");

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
             COUNT(CASE WHEN status = 'completed' THEN 1 END)::int AS completed
           FROM production_orders
           WHERE tenant_id = $1`,
          [tenantId]
        );
        const orderSummary = poRes.rows[0];

        // 2. Inspections & Quantities Aggregation
        let inspWhere = `WHERE qi.tenant_id = $1`;
        const inspParams: unknown[] = [tenantId];

        if (fromDate) {
          inspParams.push(fromDate);
          inspWhere += ` AND qi.created_at >= $${inspParams.length}::timestamptz`;
        }
        if (toDate) {
          inspParams.push(toDate);
          inspWhere += ` AND qi.created_at <= $${inspParams.length}::timestamptz`;
        }
        if (stageFilter && stageFilter !== "ALL") {
          inspParams.push(stageFilter);
          inspWhere += ` AND qi.stage = $${inspParams.length}`;
        }

        const totalsRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_inspections,
             COUNT(CASE WHEN qi.status = 'approved' THEN 1 END)::int AS approved_count,
             COUNT(CASE WHEN qi.status = 'rejected' THEN 1 END)::int AS rejected_count,
             COUNT(CASE WHEN qi.status = 'rework_required' THEN 1 END)::int AS rework_required_count,
             COUNT(CASE WHEN qi.status IN ('in_progress', 'draft') THEN 1 END)::int AS in_progress_count,
             COUNT(CASE WHEN qi.status = 'completed' THEN 1 END)::int AS completed_count,
             COALESCE(SUM(qi.inspected_quantity), 0)::int AS total_inspected_qty,
             COALESCE(SUM(qi.accepted_quantity), 0)::int AS total_accepted_qty,
             COALESCE(SUM(qi.rework_quantity), 0)::int AS total_rework_qty,
             COALESCE(SUM(qi.rejected_quantity), 0)::int AS total_rejected_qty,
             -- First Pass Yield calculation (PRD 14.2): excludes reinspections
             COALESCE(SUM(CASE WHEN qi.is_reinspection = false THEN qi.inspected_quantity ELSE 0 END), 0)::int AS first_pass_inspected_qty,
             COALESCE(SUM(CASE WHEN qi.is_reinspection = false THEN qi.accepted_quantity ELSE 0 END), 0)::int AS first_pass_accepted_qty
           FROM qc_inspections qi
           ${inspWhere}`,
          inspParams
        );
        const totals = totalsRes.rows[0];

        // First Pass Yield calculation: accepted on first inspection / inspected on first inspection * 100
        const fpy = totals.first_pass_inspected_qty > 0
          ? Number(((totals.first_pass_accepted_qty / totals.first_pass_inspected_qty) * 100).toFixed(1))
          : 0;

        const reworkRate = totals.total_inspected_qty > 0
          ? Number(((totals.total_rework_qty / totals.total_inspected_qty) * 100).toFixed(1))
          : 0;

        const rejectionRate = totals.total_inspected_qty > 0
          ? Number(((totals.total_rejected_qty / totals.total_inspected_qty) * 100).toFixed(1))
          : 0;

        // 3. Total Defects Count & Defect Rate
        const defectCountRes = await client.query(
          `SELECT COUNT(*)::int AS total_defects
           FROM qc_defects qd
           JOIN qc_inspections qi ON qi.id = qd.inspection_id AND qi.tenant_id = qd.tenant_id
           ${inspWhere.replace(/qi\.tenant_id/g, "qd.tenant_id")}`,
          inspParams
        );
        const totalDefects = defectCountRes.rows[0].total_defects || 0;
        const defectRate = totals.total_inspected_qty > 0
          ? Number(((totalDefects / totals.total_inspected_qty) * 100).toFixed(1))
          : 0;

        // 4. Rework & Rejection Case Tracking
        const rwRes = await client.query(
          `SELECT 
             COUNT(*)::int AS total_rework_orders,
             COUNT(CASE WHEN rework_status IN ('open', 'assigned', 'in_progress', 'awaiting_reinspection') THEN 1 END)::int AS open_cases,
             COUNT(CASE WHEN rework_status IN ('open', 'assigned', 'in_progress', 'awaiting_reinspection') AND target_completion_date < NOW() THEN 1 END)::int AS overdue_cases,
             COUNT(CASE WHEN rework_status = 'completed' THEN 1 END)::int AS completed_cases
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
           WHERE tenant_id = $1`,
          [tenantId]
        );
        const dispatchSummary = clRes.rows[0];

        // 6. Stage-Wise Breakdown (Inline vs Midline vs Final)
        const stageRes = await client.query(
          `SELECT 
             stage,
             COUNT(*)::int AS inspections_count,
             COALESCE(SUM(inspected_quantity), 0)::int AS inspected_qty,
             COALESCE(SUM(accepted_quantity), 0)::int AS accepted_qty,
             COALESCE(SUM(rework_quantity), 0)::int AS rework_qty,
             COALESCE(SUM(rejected_quantity), 0)::int AS rejected_qty,
             COALESCE(SUM(CASE WHEN is_reinspection = false THEN inspected_quantity ELSE 0 END), 0)::int AS fp_inspected,
             COALESCE(SUM(CASE WHEN is_reinspection = false THEN accepted_quantity ELSE 0 END), 0)::int AS fp_accepted
           FROM qc_inspections
           WHERE tenant_id = $1
           GROUP BY stage
           ORDER BY CASE stage 
             WHEN 'raw_material' THEN 1 
             WHEN 'component' THEN 2 
             WHEN 'white_goods' THEN 3 
             WHEN 'inline' THEN 4 
             WHEN 'midline' THEN 5 
             WHEN 'final' THEN 6 
             ELSE 7 END`,
          [tenantId]
        );

        const stageMetrics = stageRes.rows.map((s) => ({
          stage: s.stage,
          inspectionsCount: s.inspections_count,
          inspectedQty: s.inspected_qty,
          acceptedQty: s.accepted_qty,
          reworkQty: s.rework_qty,
          rejectedQty: s.rejected_qty,
          fpy: s.fp_inspected > 0 ? Number(((s.fp_accepted / s.fp_inspected) * 100).toFixed(1)) : 0,
          reworkRate: s.inspected_qty > 0 ? Number(((s.rework_qty / s.inspected_qty) * 100).toFixed(1)) : 0,
          rejectionRate: s.inspected_qty > 0 ? Number(((s.rejected_qty / s.inspected_qty) * 100).toFixed(1)) : 0,
        }));

        // 7. Top Defect Categories
        const defectCatRes = await client.query(
          `SELECT 
             qd.defect_category,
             COUNT(*)::int AS count,
             COUNT(CASE WHEN qd.severity = 'critical' THEN 1 END)::int AS critical_count,
             COUNT(CASE WHEN qd.severity = 'major' THEN 1 END)::int AS major_count,
             COUNT(CASE WHEN qd.severity = 'minor' THEN 1 END)::int AS minor_count,
             COUNT(CASE WHEN qd.action_recommended = 'rework' THEN 1 END)::int AS rework_count,
             COUNT(CASE WHEN qd.action_recommended = 'scrap_reject' THEN 1 END)::int AS scrap_count
           FROM qc_defects qd
           WHERE qd.tenant_id = $1
           GROUP BY qd.defect_category
           ORDER BY count DESC
           LIMIT 8`,
          [tenantId]
        );

        // 8. Product-wise Defect Breakdown
        const prodRes = await client.query(
          `SELECT 
             p.id, p.name AS product_name, p.sku, p.finish,
             COUNT(DISTINCT qi.id)::int AS inspections_count,
             COALESCE(SUM(qi.inspected_quantity), 0)::int AS total_inspected_qty,
             COALESCE(SUM(qi.accepted_quantity), 0)::int AS total_accepted_qty,
             COUNT(qd.id)::int AS defects_count
           FROM products p
           JOIN qc_inspections qi ON qi.product_id = p.id AND qi.tenant_id = p.tenant_id
           LEFT JOIN qc_defects qd ON qd.inspection_id = qi.id AND qd.tenant_id = p.tenant_id
           WHERE p.tenant_id = $1
           GROUP BY p.id, p.name, p.sku, p.finish
           ORDER BY defects_count DESC
           LIMIT 10`,
          [tenantId]
        );

        // 9. Inspector Performance
        const inspPerfRes = await client.query(
          `SELECT 
             u.id, u.full_name, u.email,
             COUNT(qi.id)::int AS inspections_completed,
             COALESCE(SUM(qi.inspected_quantity), 0)::int AS total_pieces_inspected,
             COALESCE(SUM(qi.accepted_quantity), 0)::int AS total_accepted,
             COALESCE(SUM(qi.rework_quantity), 0)::int AS total_rework,
             COALESCE(SUM(qi.rejected_quantity), 0)::int AS total_rejected
           FROM users u
           JOIN qc_inspections qi ON qi.inspector_id = u.id
           WHERE qi.tenant_id = $1
           GROUP BY u.id, u.full_name, u.email
           ORDER BY inspections_completed DESC`,
          [tenantId]
        );

        const inspectorPerformance = inspPerfRes.rows.map((r) => ({
          id: r.id,
          fullName: r.full_name,
          email: r.email,
          inspectionsCompleted: r.inspections_completed,
          totalPiecesInspected: r.total_pieces_inspected,
          passRate: r.total_pieces_inspected > 0
            ? Number(((r.total_accepted / r.total_pieces_inspected) * 100).toFixed(1))
            : 0,
          reworkRate: r.total_pieces_inspected > 0
            ? Number(((r.total_rework / r.total_pieces_inspected) * 100).toFixed(1))
            : 0,
        }));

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
            inspections: totals,
            rates: {
              firstPassYield: fpy,
              reworkRate,
              rejectionRate,
              defectRate,
              totalDefects,
            },
            rework: reworkCases,
            rejections: rejectionSummary,
            dispatch: dispatchSummary,
          },
          stageMetrics,
          topDefectCategories: defectCatRes.rows,
          productPerformance: prodRes.rows,
          inspectorPerformance,
          recentInspections: recentInspRes.rows,
        };
      }
    );

    return NextResponse.json({ success: true, ...data });
  } catch (error: any) {
    console.error("GET /api/reports/dashboard error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load dashboard metrics" },
      { status: 500 }
    );
  }
}
