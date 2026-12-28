import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { readPage, uuidOrNull } from "@/lib/paging";
import { createOrder, createOrderSchema, OrderError } from "@/lib/orders/create";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "orders:read")) {
    return NextResponse.json({ error: "Your role cannot view orders." }, { status: 403 });
  }

  const params = req.nextUrl.searchParams, { q, like, limit, offset } = readPage(params);
  // One order can hold hundreds of lots. The list shows the first few; ?id= returns that order in full.
  const only = uuidOrNull(params.get("id")), lineLimit = only ? 2000 : 8;
  const { orders, total, counts } = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const from = `FROM production_orders po LEFT JOIN customers c ON c.id = po.customer_id AND c.tenant_id = po.tenant_id
        WHERE po.tenant_id = $1 AND ($2::uuid IS NULL OR po.id = $2)
        ${q ? `AND (po.order_number ILIKE $3 ESCAPE '\\' OR to_jsonb(po)->>'sales_order_number' ILIKE $3 ESCAPE '\\' OR c.name ILIKE $3 ESCAPE '\\' OR po.id IN (SELECT i.order_id FROM production_order_items i
          JOIN products p ON p.id = i.product_id AND p.tenant_id = i.tenant_id
          WHERE i.tenant_id = $1 AND (p.sku ILIKE $3 ESCAPE '\\' OR p.name ILIKE $3 ESCAPE '\\' OR i.batch_number ILIKE $3 ESCAPE '\\')))` : ""}`;
      const values = [session.user.tenantId, only, ...(q ? [like] : [])];
      const counts = Object.fromEntries((await client.query(`SELECT po.status, count(*)::int n ${from} GROUP BY po.status`, values)).rows.map((r) => [r.status, r.n])) as Record<string, number>;
      const res = await client.query(
        `WITH page AS (SELECT po.*, c.name customer_name, c.code customer_code ${from} ORDER BY po.created_at DESC, po.id LIMIT ${limit} OFFSET ${offset}),
         lines AS (SELECT poi.*, row_number() OVER (PARTITION BY poi.order_id ORDER BY poi.created_at, poi.batch_number NULLS FIRST, poi.id) line_no
           FROM production_order_items poi WHERE poi.tenant_id = $1 AND poi.order_id IN (SELECT id FROM page))
         SELECT po.id, po.order_number, to_jsonb(po)->>'sales_order_number' AS sales_order_number, po.order_date, po.target_dispatch_date,
                po.priority, po.status, po.notes, po.created_at,
                po.customer_id, po.customer_name, po.customer_code,
                COUNT(poi.id)::int AS item_count,
                COALESCE(SUM(poi.ordered_quantity), 0)::bigint::float8 AS total_quantity,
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
                      'stageTasks', (SELECT coalesce(json_agg(json_build_object('id',st.id,'stage',st.stage,
                        'plannedDate',st.planned_date,'assignedTo',st.assigned_to,'delayReason',st.delay_reason)
                        ORDER BY st.planned_date), '[]'::json) FROM production_stage_tasks st
                        WHERE st.tenant_id=poi.tenant_id AND st.order_item_id=poi.id),
                      'clearedQuantity', poi.final_qc_cleared_quantity,
                      'dispatchedQuantity', poi.dispatched_quantity,
                      'status', poi.status
                    ) ORDER BY poi.line_no
                  ) FILTER (WHERE poi.line_no <= ${lineLimit}), '[]'::json
                ) AS items
         FROM page po
         LEFT JOIN lines poi ON poi.order_id = po.id
         LEFT JOIN products p ON p.id = poi.product_id AND p.tenant_id = poi.tenant_id
         GROUP BY to_jsonb(po), po.id, po.order_number, po.order_date, po.target_dispatch_date, po.priority, po.status, po.notes, po.created_at,
                  po.customer_id, po.customer_name, po.customer_code
         ORDER BY po.created_at DESC, po.id`, values);
      return { orders: res.rows, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
    }
  );

  return NextResponse.json({ success: true, orders, total, counts, hasMore: offset + orders.length < total });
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
    return NextResponse.json({ error: parsed.error.issues.find((issue) => issue.code === "custom")?.message || "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { orderNumber } = parsed.data;

  let newOrder;
  try {
    newOrder = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    (client) => createOrder(client, { tenantId: session.user.tenantId!, userId: session.user.userId }, parsed.data)
  );
  } catch (error) {
    if (error instanceof OrderError) return NextResponse.json({ error: error.message }, { status: 400 });
    if ((error as { code?: string }).code === "23505") return NextResponse.json({ error: `Order number ${orderNumber.toUpperCase()} is already in use.` }, { status: 409 });
    if (error instanceof Error && /supplier/i.test(error.message)) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("POST /api/orders error:", error);
    return NextResponse.json({ error: "The order was not created. Try again." }, { status: 500 });
  }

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
