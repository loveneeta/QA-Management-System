import { LIST_LIMIT, newest, readPage } from "@/lib/paging";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";
import { orderStopped } from "@/lib/orders/status";
import { operationsReady } from "@/lib/operations/ready";
import { getOrderLineProgress } from "@/lib/manufacturing";

const createShipmentSchema = z.object({
  clearanceId: z.string().uuid(),
  quantityShipped: z.number().int().min(1, "Quantity shipped must be at least 1"),
  carrierName: z.string().min(1, "Carrier name is required"),
  waybillOrTracking: z.string().optional(),
  destinationAddress: z.string().optional(),
  notes: z.string().optional(),
});

class ShipmentRuleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function GET(req: NextRequest) {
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

  const { searchParams } = new URL(req.url);
  const clearanceId = searchParams.get("clearanceId");
  if (clearanceId && !z.string().uuid().safeParse(clearanceId).success) {
    return NextResponse.json({ error: "Invalid clearanceId parameter." }, { status: 400 });
  }

  try {
    const page = newest(await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT s.id, s.shipment_number, s.clearance_id, s.waybill_or_tracking,
                 s.carrier_name, s.quantity_shipped, s.destination_address,
                 s.dispatched_at, s.notes, s.created_at, to_jsonb(s)->'packing' AS packing,
                 dc.clearance_number, dc.status AS clearance_status,
                 dc.cleared_quantity, dc.dispatched_quantity AS total_cleared_dispatched,
                 po.id AS order_id, po.order_number,
                 p.id AS product_id, p.name AS product_name, p.sku,
                 u.full_name AS dispatched_by_name
          FROM qc_dispatch_shipments s
          JOIN qc_dispatch_clearances dc ON dc.id = s.clearance_id AND dc.tenant_id = s.tenant_id
          JOIN production_orders po ON po.id = dc.order_id AND po.tenant_id = s.tenant_id
          JOIN products p ON p.id = dc.product_id AND p.tenant_id = s.tenant_id
          JOIN users u ON u.id = s.dispatched_by
          WHERE s.tenant_id = $1
        `;
        const params: unknown[] = [session.user.tenantId];

        if (clearanceId) {
          params.push(clearanceId);
          query += ` AND s.clearance_id = $${params.length}`;
        }

        const { q, like } = readPage(searchParams);
        if (q) {
          params.push(like);
          query += ` AND concat_ws(' ', s.shipment_number, dc.clearance_number, po.order_number, p.sku, p.name, s.carrier_name, s.waybill_or_tracking) ILIKE $${params.length} ESCAPE '\\'`;
        }
        query += ` ORDER BY s.dispatched_at DESC LIMIT ${LIST_LIMIT + 1}`;

        const res = await client.query(query, params);
        return res.rows;
      }
    ));

    return NextResponse.json({ success: true, shipments: page.rows, hasMore: page.hasMore });
  } catch (error: any) {
    console.error("GET /api/dispatch/shipments error:", error);
    return NextResponse.json({ error: "Failed to load shipments" }, { status: 500 });
  }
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

  // SEGREGATION OF DUTIES: Must have dispatch:ship permission (QA Manager, Company Admin, Production Supervisor)
  if (!hasPermission(session.user.roleId, "dispatch:ship") && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: You lack permissions to log dispatch shipments." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createShipmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const {
    clearanceId,
    quantityShipped,
    carrierName,
    waybillOrTracking,
    destinationAddress,
    notes,
  } = parsed.data;

  try {
    const result = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Fetch clearance & check existence
        const clRes = await client.query(
          `SELECT dc.id, dc.clearance_number, dc.status, dc.cleared_quantity, dc.dispatched_quantity,
                  (dc.cleared_quantity - dc.dispatched_quantity) AS remaining_quantity,
                  dc.order_item_id, po.id AS order_id, po.order_number, po.status AS order_status, p.name AS product_name, p.sku
           FROM qc_dispatch_clearances dc
           JOIN production_orders po ON po.id = dc.order_id AND po.tenant_id = dc.tenant_id
           JOIN products p ON p.id = dc.product_id AND p.tenant_id = dc.tenant_id
           WHERE dc.id = $1 AND dc.tenant_id = $2 FOR UPDATE OF dc`,
          [clearanceId, session.user.tenantId]
        );

        if (clRes.rows.length === 0) {
          throw new ShipmentRuleError("Dispatch clearance not found for this tenant.", 404);
        }

        const cl = clRes.rows[0];
        if (!["eligible", "partially_dispatched"].includes(cl.status)) {
          throw new ShipmentRuleError(
            `Clearance ${cl.clearance_number} is not eligible for dispatch (status: ${cl.status}).`,
            409
          );
        }
        const stopped = orderStopped({ order_number: cl.order_number, status: cl.order_status });
        if (stopped) throw new ShipmentRuleError(stopped, 409);
        if (await operationsReady(client)) {
          const buyer = (await client.query("SELECT result,inspector FROM buyer_inspections WHERE tenant_id=$1 AND order_id=$2 ORDER BY created_at DESC LIMIT 1", [session.user.tenantId, cl.order_id])).rows[0];
          if (buyer && ["pending", "failed"].includes(buyer.result)) throw new ShipmentRuleError(buyer.result === "pending" ? `The buyer's inspection by ${buyer.inspector} is still waiting.` : "The buyer's inspection failed. Record a new one that passed before shipping.", 409);
        }
        const progress=await getOrderLineProgress(client,session.user.tenantId!,cl.order_item_id);
        if (progress && progress.next < progress.steps.length)
          throw new ShipmentRuleError("Complete manufacturing and packing checks before dispatch.", 409);
        const remaining = cl.cleared_quantity - cl.dispatched_quantity;
        if (remaining <= 0) {
          throw new ShipmentRuleError(`Clearance ${cl.clearance_number} is already fully dispatched.`, 409);
        }
        if (quantityShipped > remaining) {
          throw new ShipmentRuleError(
            `Cannot dispatch ${quantityShipped} units. Only ${remaining} units remaining on clearance ${cl.clearance_number}.`,
            400
          );
        }

        // 2. Generate shipment sequence
        await lockNumberSequence(client, session.user.tenantId!, "shipments");
        const year = new Date().getFullYear();
        const countRes = await client.query(
          `SELECT COALESCE(MAX(substring(shipment_number from '([0-9]+)$')::bigint),0)::text as count FROM qc_dispatch_shipments WHERE tenant_id = $1 AND shipment_number LIKE $2`,
          [session.user.tenantId, `SHP-${year}-%`]
        );
        const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
        const shipmentNumber = `SHP-${year}-${seq}`;

        // 3. Insert shipment record (trigger validates and updates clearance + order item quantities)
        const insertRes = await client.query(
          `INSERT INTO qc_dispatch_shipments (
             tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
             quantity_shipped, destination_address, dispatched_by, notes
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, $9
           ) RETURNING *`,
          [
            session.user.tenantId,
            clearanceId,
            shipmentNumber,
            waybillOrTracking || null,
            carrierName,
            quantityShipped,
            destinationAddress || null,
            session.user.userId,
            notes || null,
          ]
        );
        const shipment = insertRes.rows[0];

        // 4. Fetch updated clearance state
        const updatedClRes = await client.query(
          `SELECT id, clearance_number, status, cleared_quantity, dispatched_quantity,
                  (cleared_quantity - dispatched_quantity) AS remaining_quantity
           FROM qc_dispatch_clearances WHERE id = $1 AND tenant_id=$2`,
          [clearanceId, session.user.tenantId]
        );
        const updatedClearance = updatedClRes.rows[0];

        return {
          shipment,
          clearance: updatedClearance,
          clearanceNumber: cl.clearance_number,
          orderNumber: cl.order_number,
          productSku: cl.sku,
        };
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "DISPATCH_SHIPMENT_CREATED",
      entityType: "qc_dispatch_shipments",
      entityId: result.shipment.id,
      changes: {
        shipmentNumber: result.shipment.shipment_number,
        clearanceId,
        clearanceNumber: result.clearanceNumber,
        orderNumber: result.orderNumber,
        productSku: result.productSku,
        quantityShipped,
        carrierName,
        waybillOrTracking,
        remainingClearanceQuantity: result.clearance.remaining_quantity,
        clearanceStatus: result.clearance.status,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Shipment ${result.shipment.shipment_number} recorded successfully.`,
      shipment: result.shipment,
      clearance: result.clearance,
    });
  } catch (error: any) {
    if (error instanceof ShipmentRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("POST /api/dispatch/shipments error:", error);
    return NextResponse.json(
      { error: "Failed to record dispatch shipment" },
      { status: 500 }
    );
  }
}
