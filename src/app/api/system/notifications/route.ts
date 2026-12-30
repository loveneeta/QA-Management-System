import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { withTenantContext } from "@/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Unauthorized or tenant not selected" }, { status: 401 });
  }

  // BUG-007 FIX: Enforce RBAC so EMPLOYEE_REPORTER / INTEGRATION_SERVICE cannot read tenant-wide QC alerts
  const canViewAll =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");
  const canViewAlerts = canViewAll || hasPermission(session.user.roleId, "qc:read_assigned");

  if (!canViewAlerts) {
    return NextResponse.json(
      { error: "Forbidden: You lack permissions to view operational quality notifications." },
      { status: 403 }
    );
  }

  try {
    const tenantId = session.user.tenantId;
    const scopeClause = canViewAll ? "true" : assignedInspectionScope(session.user.roleId, 2, "i");
    const scopedParams = canViewAll ? [tenantId] : [tenantId, session.user.userId];
    const alerts = await withTenantContext(
      {
        tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const pendingRes = await client.query(
          `SELECT i.id, i.inspection_number, i.stage, i.status, i.inspected_quantity,
                  i.rework_quantity, i.rejected_quantity, i.created_at,
                  p.name AS product_name, p.sku AS product_sku,
                  o.order_number
           FROM qc_inspections i
           JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
           JOIN production_orders o ON o.id = i.order_id AND o.tenant_id = i.tenant_id
           WHERE i.tenant_id = $1 AND i.status IN ('submitted', 'under_review')
             AND (${scopeClause})
           ORDER BY i.created_at DESC
           LIMIT 10`,
          scopedParams
        );

        const criticalDefectsRes = await client.query(
          `SELECT d.id, d.defect_code, d.defect_category, d.severity, d.description,
                  d.action_recommended, d.cad_x, d.cad_y, d.created_at,
                  i.inspection_number, i.stage,
                  p.sku AS product_sku
           FROM qc_defects d
           JOIN qc_inspections i ON i.id = d.inspection_id AND i.tenant_id = d.tenant_id
           JOIN products p ON p.id = i.product_id AND p.tenant_id = d.tenant_id
           WHERE d.tenant_id = $1 AND d.severity IN ('critical', 'major')
             AND (${scopeClause})
           ORDER BY d.created_at DESC
           LIMIT 10`,
          scopedParams
        );

        const rejectionsRes = await client.query(
          `SELECT r.id, r.rejection_number, r.quantity, r.reason, r.severity,
                  r.disposition_status, r.created_at,
                  p.sku AS product_sku,
                  o.order_number
           FROM qc_rejections r
           JOIN qc_inspections i ON i.id = r.inspection_id AND i.tenant_id = r.tenant_id
           JOIN products p ON p.id = r.product_id AND p.tenant_id = r.tenant_id
           JOIN production_orders o ON o.id = r.order_id AND o.tenant_id = r.tenant_id
           WHERE r.tenant_id = $1 AND r.disposition_status = 'pending_disposition'
             AND (${scopeClause})
           ORDER BY r.created_at DESC
           LIMIT 10`,
          scopedParams
        );

        const reworkRes = await client.query(
          `SELECT rw.id, rw.rework_number, rw.defect_category, rw.defect_description,
                  rw.affected_quantity, rw.severity, rw.rework_status, rw.target_completion_date,
                  p.sku AS product_sku,
                  o.order_number
           FROM rework_orders rw
           JOIN qc_inspections i ON i.id = rw.original_inspection_id AND i.tenant_id = rw.tenant_id
           JOIN products p ON p.id = rw.product_id AND p.tenant_id = rw.tenant_id
           JOIN production_orders o ON o.id = rw.order_id AND o.tenant_id = rw.tenant_id
           WHERE rw.tenant_id = $1 AND rw.rework_status IN ('open', 'assigned', 'in_progress', 'reinspection_failed')
             AND (${canViewAll ? "true" : `rw.assigned_to_user_id = $2 OR (${scopeClause})`})
           ORDER BY rw.target_completion_date ASC NULLS LAST
           LIMIT 10`,
          scopedParams
        );

        const summary = {
          pendingApprovalsCount: pendingRes.rowCount || 0,
          criticalDefectsCount: criticalDefectsRes.rowCount || 0,
          pendingRejectionsCount: rejectionsRes.rowCount || 0,
          activeReworkCount: reworkRes.rowCount || 0,
          requiresImmediateAction:
            (pendingRes.rowCount || 0) > 0 ||
            (rejectionsRes.rowCount || 0) > 0 ||
            (criticalDefectsRes.rowCount || 0) > 0,
        };

        return {
          summary,
          pendingApprovals: pendingRes.rows,
          criticalDefects: criticalDefectsRes.rows,
          pendingRejections: rejectionsRes.rows,
          activeRework: reworkRes.rows,
          generatedAt: new Date().toISOString(),
        };
      }
    );

    return NextResponse.json(alerts, { headers: { "Cache-Control": "no-store" } });
  } catch (err: unknown) {
    console.error("GET /api/system/notifications error:", err);
    return NextResponse.json({ error: "Failed to load notifications." }, { status: 500 });
  }
}
