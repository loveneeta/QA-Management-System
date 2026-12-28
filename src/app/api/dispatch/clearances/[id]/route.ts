import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: clearanceId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clearanceId)) {
    return NextResponse.json({ error: "Invalid clearance ID." }, { status: 400 });
  }
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "dispatch:read") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const data = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const clRes = await client.query(
          `SELECT dc.id, dc.clearance_number, dc.status, dc.cleared_quantity, dc.dispatched_quantity,
                  (dc.cleared_quantity - dc.dispatched_quantity) AS remaining_quantity,
                  dc.packaging_verified, dc.labeling_verified, dc.customer_requirements_verified,
                  dc.notes, dc.cleared_at, dc.updated_at,
                  po.id AS order_id, po.order_number, po.priority AS order_priority,
                  poi.id AS order_item_id, poi.batch_number, poi.ordered_quantity,
                  p.id AS product_id, p.name AS product_name, p.sku, p.finish,
                  qi.id AS inspection_id, qi.inspection_number, qi.status AS inspection_status,
                  u.full_name AS approved_by_name,
                  c.name AS customer_name, c.code AS customer_code
           FROM qc_dispatch_clearances dc
           JOIN production_orders po ON po.id = dc.order_id AND po.tenant_id = dc.tenant_id
           JOIN production_order_items poi ON poi.id = dc.order_item_id AND poi.tenant_id = dc.tenant_id
           JOIN products p ON p.id = dc.product_id AND p.tenant_id = dc.tenant_id
           JOIN qc_inspections qi ON qi.id = dc.inspection_id AND qi.tenant_id = dc.tenant_id
           JOIN users u ON u.id = dc.approved_by
           LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = dc.tenant_id
           WHERE dc.id = $1 AND dc.tenant_id = $2`,
          [clearanceId, session.user.tenantId]
        );

        if (clRes.rows.length === 0) {
          return null;
        }
        const clearance = clRes.rows[0];

        // Fetch shipments for this clearance
        const shpRes = await client.query(
          `SELECT s.id, s.shipment_number, s.waybill_or_tracking, s.carrier_name,
                  s.quantity_shipped, s.destination_address, s.dispatched_at, s.notes,
                  u.full_name AS dispatched_by_name
           FROM qc_dispatch_shipments s
           JOIN users u ON u.id = s.dispatched_by
           WHERE s.clearance_id = $1 AND s.tenant_id = $2
           ORDER BY s.dispatched_at DESC`,
          [clearanceId, session.user.tenantId]
        );

        return {
          clearance,
          shipments: shpRes.rows,
        };
      }
    );

    if (!data) {
      return NextResponse.json({ error: "Dispatch clearance not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, ...data });
  } catch (error: any) {
    console.error("GET /api/dispatch/clearances/[id] error:", error);
    return NextResponse.json({ error: "Failed to load clearance" }, { status: 500 });
  }
}
