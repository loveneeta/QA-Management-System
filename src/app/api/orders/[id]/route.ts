import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const updateOrderSchema = z.object({
  status: z.enum([
    "draft",
    "pending_inline_qc",
    "in_production",
    "qc_in_progress",
    "dispatch_ready",
    "dispatched",
    "on_hold",
  ]).optional(),
  priority: z.enum(["standard", "rush", "urgent"]).optional(),
  targetDispatchDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)).optional(),
  notes: z.string().nullable().optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: orderId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const order = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT po.id, po.order_number, po.order_date, po.target_dispatch_date,
                po.priority, po.status, po.notes, po.created_at, po.updated_at,
                c.id AS customer_id, c.name AS customer_name, c.code AS customer_code, c.contact_email,
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', poi.id,
                      'productId', poi.product_id,
                      'productName', p.name,
                      'sku', p.sku,
                      'material', p.material,
                      'orderedQuantity', poi.ordered_quantity,
                      'batchNumber', poi.batch_number,
                      'status', poi.status
                    )
                  ) FILTER (WHERE poi.id IS NOT NULL), '[]'::json
                ) AS items
         FROM production_orders po
         LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = po.tenant_id
         LEFT JOIN production_order_items poi ON poi.order_id = po.id AND poi.tenant_id = po.tenant_id
         LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = po.tenant_id
         WHERE po.tenant_id = $1 AND po.id = $2
         GROUP BY po.id, po.order_number, po.order_date, po.target_dispatch_date,
                  po.priority, po.status, po.notes, po.created_at, po.updated_at,
                  c.id, c.name, c.code, c.contact_email`,
        [session.user.tenantId, orderId]
      );
      return res.rows[0] || null;
    }
  );

  if (!order) {
    return NextResponse.json({ error: "Order not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ success: true, order });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: orderId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "orders:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  const updatedOrder = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify order belongs to tenant
      const check = await client.query(
        "SELECT id, order_number, status FROM production_orders WHERE id = $1 AND tenant_id = $2",
        [orderId, session.user.tenantId]
      );
      if (check.rows.length === 0) {
        throw new Error("Order not found in this company.");
      }

      const res = await client.query(
        `UPDATE production_orders
         SET 
           status = COALESCE($1, status),
           priority = COALESCE($2, priority),
           target_dispatch_date = CASE WHEN $3::timestamptz IS NOT NULL THEN $3::timestamptz ELSE target_dispatch_date END,
           notes = COALESCE($4, notes),
           updated_at = NOW()
         WHERE id = $5 AND tenant_id = $6
         RETURNING id, order_number, target_dispatch_date, priority, status, notes, updated_at`,
        [
          data.status || null,
          data.priority || null,
          data.targetDispatchDate ? new Date(data.targetDispatchDate) : null,
          data.notes || null,
          orderId,
          session.user.tenantId,
        ]
      );
      return res.rows[0];
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "ORDER_STATUS_UPDATED",
    entityType: "production_order",
    entityId: orderId,
    changes: data,
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, order: updatedOrder });
}
