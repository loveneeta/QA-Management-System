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

  const canViewReports =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "reports:view_all") ||
    hasPermission(session.user.roleId, "reports:read_all");

  if (!canViewReports) {
    return NextResponse.json(
      { error: "Forbidden: You lack permissions to view inspection reports." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const fromDate = searchParams.get("from");
  const toDate = searchParams.get("to");
  const stage = searchParams.get("stage");
  const status = searchParams.get("status");
  const sku = searchParams.get("sku");
  const categoryId = searchParams.get("categoryId");
  const inspectorId = searchParams.get("inspectorId");
  const orderId = searchParams.get("orderId");
  const limit = Math.min(500, parseInt(searchParams.get("limit") || "100", 10));

  try {
    const inspections = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT 
            qi.id, qi.inspection_number, qi.stage, qi.status,
            qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
            qi.is_reinspection, qi.created_at, qi.approved_at,
            po.id AS order_id, po.order_number, po.priority AS order_priority,
            p.id AS product_id, p.name AS product_name, p.sku, p.finish,
            cat.name AS category_name,
            c.name AS customer_name, c.code AS customer_code,
            u.full_name AS inspector_name,
            appr_u.full_name AS approved_by_name,
            fl.name AS floor_name,
            dc.clearance_number,
            (SELECT COUNT(*)::int FROM qc_defects qd WHERE qd.inspection_id = qi.id) AS defect_count
          FROM qc_inspections qi
          JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
          JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
          LEFT JOIN product_categories cat ON cat.id = p.category_id AND cat.tenant_id = qi.tenant_id
          LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = qi.tenant_id
          JOIN users u ON u.id = qi.inspector_id
          LEFT JOIN users appr_u ON appr_u.id = qi.approved_by
          LEFT JOIN factory_floors fl ON fl.id = qi.floor_id AND fl.tenant_id = qi.tenant_id
          LEFT JOIN qc_dispatch_clearances dc ON dc.inspection_id = qi.id AND dc.tenant_id = qi.tenant_id
          WHERE qi.tenant_id = $1
        `;
        const params: unknown[] = [session.user.tenantId];

        if (fromDate) {
          params.push(fromDate);
          query += ` AND qi.created_at >= $${params.length}::timestamptz`;
        }
        if (toDate) {
          params.push(toDate);
          query += ` AND qi.created_at <= $${params.length}::timestamptz`;
        }
        if (stage && stage !== "ALL") {
          params.push(stage);
          query += ` AND qi.stage = $${params.length}`;
        }
        if (status && status !== "ALL") {
          params.push(status);
          query += ` AND qi.status = $${params.length}`;
        }
        if (sku) {
          params.push(`%${sku}%`);
          query += ` AND (p.sku ILIKE $${params.length} OR p.name ILIKE $${params.length})`;
        }
        if (categoryId) {
          params.push(categoryId);
          query += ` AND p.category_id = $${params.length}`;
        }
        if (inspectorId) {
          params.push(inspectorId);
          query += ` AND qi.inspector_id = $${params.length}`;
        }
        if (orderId) {
          params.push(orderId);
          query += ` AND qi.order_id = $${params.length}`;
        }

        query += ` ORDER BY qi.created_at DESC LIMIT $${params.length + 1}`;
        params.push(limit);

        const res = await client.query(query, params);
        return res.rows;
      }
    );

    return NextResponse.json({ success: true, count: inspections.length, inspections });
  } catch (error: any) {
    console.error("GET /api/reports/inspections error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to load inspection reports" },
      { status: 500 }
    );
  }
}
