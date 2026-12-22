import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { createManufacturingPlan, routingSchema } from "@/lib/manufacturing";

const orderItemInputSchema = z.object({
  productId: z.string().uuid(),
  orderedQuantity: z.number().int().positive(),
  batchNumber: z.string().max(100).optional(),
  routing: routingSchema,
});

const createOrderSchema = z.object({
  customerId: z.string().uuid().optional(),
  orderNumber: z.string().min(2).max(100),
  targetDispatchDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}/)),
  priority: z.enum(["standard", "rush", "urgent"]).default("standard"),
  notes: z.string().optional(),
  items: z.array(orderItemInputSchema).min(1),
});

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const orders = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT po.id, po.order_number, po.order_date, po.target_dispatch_date,
                po.priority, po.status, po.notes, po.created_at,
                c.id AS customer_id, c.name AS customer_name, c.code AS customer_code,
                COUNT(poi.id)::int AS item_count,
                COALESCE(SUM(poi.ordered_quantity), 0)::int AS total_quantity,
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', poi.id,
                      'productId', poi.product_id,
                      'productName', p.name,
                      'sku', p.sku,
                      'orderedQuantity', poi.ordered_quantity,
                      'batchNumber', poi.batch_number,
                      'routing', (SELECT json_build_object('id',mp.id,'sourcing',mp.sourcing,
                        'entryStage',mp.entry_stage,'supplierName',mp.supplier_name)
                        FROM manufacturing_plans mp WHERE mp.tenant_id=poi.tenant_id AND mp.order_item_id=poi.id),
                      'status', poi.status
                    )
                  ) FILTER (WHERE poi.id IS NOT NULL), '[]'::json
                ) AS items
         FROM production_orders po
         LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = po.tenant_id
         LEFT JOIN production_order_items poi ON poi.order_id = po.id AND poi.tenant_id = po.tenant_id
         LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = po.tenant_id
         WHERE po.tenant_id = $1
         GROUP BY po.id, po.order_number, po.order_date, po.target_dispatch_date,
                  c.id, c.name, c.code
         ORDER BY po.created_at DESC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, orders });
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "orders:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to create production orders." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { customerId, orderNumber, targetDispatchDate, priority, notes, items } = parsed.data;

  const newOrder = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify customer belongs to tenant if provided
      if (customerId) {
        const custCheck = await client.query(
          "SELECT id FROM customers WHERE id = $1 AND tenant_id = $2",
          [customerId, session.user.tenantId]
        );
        if (custCheck.rows.length === 0) {
          throw new Error("Customer not found in this company.");
        }
      }

      // 2. Verify all products belong to this tenant
      for (const item of items) {
        const prodCheck = await client.query(
          "SELECT id FROM products WHERE id = $1 AND tenant_id = $2",
          [item.productId, session.user.tenantId]
        );
        if (prodCheck.rows.length === 0) {
          throw new Error(`Product ${item.productId} does not belong to this company.`);
        }
      }

      // 3. Insert order
      const orderRes = await client.query(
        `INSERT INTO production_orders (
           tenant_id, customer_id, order_number, target_dispatch_date, priority, status, notes
         ) VALUES ($1, $2, $3, $4, $5, 'pending_inline_qc', $6)
         RETURNING id, order_number, order_date, target_dispatch_date, priority, status, notes, created_at`,
        [
          session.user.tenantId,
          customerId || null,
          orderNumber.toUpperCase(),
          new Date(targetDispatchDate),
          priority,
          notes || null,
        ]
      );
      const createdOrder = orderRes.rows[0];

      // 4. Insert items
      const createdItems = [];
      for (const item of items) {
        const itemRes = await client.query(
          `INSERT INTO production_order_items (
             tenant_id, order_id, product_id, ordered_quantity, batch_number, status
           ) VALUES ($1, $2, $3, $4, $5, 'pending_inline_qc')
           RETURNING id, product_id, ordered_quantity, batch_number, status`,
          [
            session.user.tenantId,
            createdOrder.id,
            item.productId,
            item.orderedQuantity,
            item.batchNumber || null,
          ]
        );
        await createManufacturingPlan(client, session.user.tenantId!, session.user.userId,
          itemRes.rows[0].id, item.productId, item.routing);
        createdItems.push(itemRes.rows[0]);
      }

      return {
        ...createdOrder,
        items: createdItems,
      };
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "ORDER_CREATED",
    entityType: "production_order",
    entityId: newOrder.id,
    changes: {
      orderNumber: newOrder.order_number,
      priority: newOrder.priority,
      itemCount: newOrder.items.length,
    },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, order: newOrder }, { status: 201 });
}
