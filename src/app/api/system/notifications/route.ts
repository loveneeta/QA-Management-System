import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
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

  try {
    const alerts = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Pending Approvals (under_review)
        const pendingRes = await client.query(`
          SELECT i.id, i.inspection_number, i.stage, i.status, i.inspected_quantity,
                 i.rework_quantity, i.rejected_quantity, i.created_at,
                 p.name AS product_name, p.sku AS product_sku,
                 o.order_number
          FROM qc_inspections i
          JOIN products p ON p.id = i.product_id
          JOIN production_orders o ON o.id = i.order_id
          WHERE i.status = 'under_review'
          ORDER BY i.created_at DESC
          LIMIT 10;
        `);

        // 2. High-Severity & Critical Defects Requiring Escalation
        const criticalDefectsRes = await client.query(`
          SELECT d.id, d.defect_code, d.defect_category, d.severity, d.description,
                 d.action_recommended, d.cad_x, d.cad_y, d.created_at,
                 i.inspection_number, i.stage,
                 p.sku AS product_sku
          FROM qc_defects d
          JOIN qc_inspections i ON i.id = d.inspection_id
          JOIN products p ON p.id = i.product_id
          WHERE d.severity IN ('critical', 'major')
          ORDER BY d.created_at DESC
          LIMIT 10;
        `);

        // 3. Pending Rejections Requiring Disposition
        const rejectionsRes = await client.query(`
          SELECT r.id, r.rejection_number, r.quantity, r.reason, r.severity,
                 r.disposition_status, r.created_at,
                 p.sku AS product_sku,
                 o.order_number
          FROM qc_rejections r
          JOIN products p ON p.id = r.product_id
          JOIN production_orders o ON o.id = r.order_id
          WHERE r.disposition_status = 'pending_disposition'
          ORDER BY r.created_at DESC
          LIMIT 10;
        `);

        // 4. In-Progress Rework Orders
        const reworkRes = await client.query(`
          SELECT rw.id, rw.rework_number, rw.defect_category, rw.defect_description,
                 rw.affected_quantity, rw.severity, rw.rework_status, rw.target_completion_date,
                 p.sku AS product_sku,
                 o.order_number
          FROM rework_orders rw
          JOIN products p ON p.id = rw.product_id
          JOIN production_orders o ON o.id = rw.order_id
          WHERE rw.rework_status IN ('pending', 'in_progress')
          ORDER BY rw.target_completion_date ASC
          LIMIT 10;
        `);

        // 5. Aggregated Notification Summary for Executive Dashboard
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

    return NextResponse.json(alerts);
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : "Internal error";
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  }
}
