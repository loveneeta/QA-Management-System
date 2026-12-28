import { LIST_LIMIT, newest, readPage } from "@/lib/paging";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";

const createClearanceSchema = z.object({
  inspectionId: z.string().uuid(),
  clearedQuantity: z.number().int().min(1),
  packagingVerified: z.literal(true),
  labelingVerified: z.literal(true),
  customerRequirementsVerified: z.literal(true),
  notes: z.string().optional(),
});
class ClearanceRuleError extends Error {
  constructor(message: string, public status: number) { super(message); }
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
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to view dispatch clearances." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const orderId = searchParams.get("orderId");

  try {
    const page = newest(await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT dc.id, dc.clearance_number, dc.status, dc.cleared_quantity, dc.dispatched_quantity,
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
          WHERE dc.tenant_id = $1
        `;
        const params: unknown[] = [session.user.tenantId];

        if (status && status !== "ALL") {
          params.push(status);
          query += ` AND dc.status = $${params.length}`;
        }

        if (orderId) {
          params.push(orderId);
          query += ` AND dc.order_id = $${params.length}`;
        }

        const { q, like } = readPage(searchParams);
        if (q) {
          params.push(like);
          query += ` AND concat_ws(' ', dc.clearance_number, po.order_number, p.sku, p.name, c.name) ILIKE $${params.length} ESCAPE '\\'`;
        }
        query += ` ORDER BY dc.cleared_at DESC LIMIT ${LIST_LIMIT + 1}`;

        const res = await client.query(query, params);
        return res.rows;
      }
    ));

    return NextResponse.json({ success: true, clearances: page.rows, hasMore: page.hasMore });
  } catch (error: any) {
    console.error("GET /api/dispatch/clearances error:", error);
    return NextResponse.json({ error: "Failed to load clearances" }, { status: 500 });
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

  // SEGREGATION OF DUTIES: Must have dispatch:clear permission (QA Inspector denied)
  if (!hasPermission(session.user.roleId, "dispatch:clear") && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: Only QA Managers and Company Admins can authorize dispatch clearances." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createClearanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const {
    inspectionId,
    clearedQuantity,
    packagingVerified,
    labelingVerified,
    customerRequirementsVerified,
    notes,
  } = parsed.data;

  try {
    const clearance = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Fetch inspection details
        const inspRes = await client.query(
          `SELECT qi.id, qi.stage, qi.status, qi.accepted_quantity, qi.order_id, qi.order_item_id, qi.product_id,
                  qi.inspection_number, po.order_number, poi.ordered_quantity
           FROM qc_inspections qi
           JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
           JOIN production_order_items poi ON poi.id = qi.order_item_id AND poi.tenant_id = qi.tenant_id
           WHERE qi.id = $1 AND qi.tenant_id = $2 FOR UPDATE OF qi`,
          [inspectionId, session.user.tenantId]
        );

        if (inspRes.rows.length === 0) {
          throw new ClearanceRuleError("Final QC inspection not found in this company.", 404);
        }
        const insp = inspRes.rows[0];

        // Strict PRD 8.4 gate: Inspection must be Final QC and approved
        if (insp.stage !== "final") {
          throw new ClearanceRuleError(`Dispatch clearance requires a Final QC inspection (stage is ${insp.stage}).`, 400);
        }
        if (insp.status !== "approved") {
          throw new ClearanceRuleError(`Dispatch clearance requires an approved Final QC inspection (status is ${insp.status}).`, 400);
        }
        if (clearedQuantity > insp.accepted_quantity) {
          throw new ClearanceRuleError(`Cleared quantity (${clearedQuantity}) cannot exceed Final QC accepted quantity (${insp.accepted_quantity}).`, 400);
        }

        const line = (await client.query("SELECT ordered_quantity,final_qc_cleared_quantity FROM production_order_items WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
          [insp.order_item_id, session.user.tenantId])).rows[0];
        const room = line.ordered_quantity - line.final_qc_cleared_quantity;
        if (clearedQuantity > room) throw new ClearanceRuleError(`Only ${room} of ${line.ordered_quantity} pieces are still to be cleared.`, 409);

        // 2. Generate Clearance Sequence
        await client.query("SELECT 1 FROM qc_dispatch_clearances WHERE tenant_id=$1 AND inspection_id=$2", [session.user.tenantId,inspectionId])
          .then(r=>{if(r.rowCount) throw new ClearanceRuleError("A clearance already exists for this inspection.", 409);});
        await lockNumberSequence(client, session.user.tenantId!, "clearances");
        const year = new Date().getFullYear();
        const countRes = await client.query(
          `SELECT COALESCE(MAX(substring(clearance_number from '([0-9]+)$')::bigint),0)::text as count FROM qc_dispatch_clearances WHERE tenant_id = $1 AND clearance_number LIKE $2`,
          [session.user.tenantId, `DSP-${year}-%`]
        );
        const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
        const clearanceNumber = `DSP-${year}-${seq}`;

        // 3. Insert clearance record
        const insertRes = await client.query(
          `INSERT INTO qc_dispatch_clearances (
             tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
             approved_by, cleared_quantity, status, packaging_verified, labeling_verified,
             customer_requirements_verified, notes
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, 'eligible', $9, $10,
             $11, $12
           ) RETURNING *`,
          [
            session.user.tenantId,
            clearanceNumber,
            inspectionId,
            insp.order_id,
            insp.order_item_id,
            insp.product_id,
            session.user.userId,
            clearedQuantity,
            packagingVerified,
            labelingVerified,
            customerRequirementsVerified,
            notes || null,
          ]
        );
        const created = insertRes.rows[0];

        // 4. Update production_order_items final_qc_cleared_quantity
        await client.query(
          `UPDATE production_order_items
           SET final_qc_cleared_quantity = final_qc_cleared_quantity + $1
           WHERE id = $2 AND tenant_id = $3`,
          [clearedQuantity, insp.order_item_id, session.user.tenantId]
        );

        // Check if entire order is cleared
        const orderCheck = await client.query(
          `SELECT COUNT(*)::int as uncleared_count
           FROM production_order_items
           WHERE order_id = $1 AND tenant_id = $2 AND final_qc_cleared_quantity < ordered_quantity`,
          [insp.order_id, session.user.tenantId]
        );

        if (orderCheck.rows[0].uncleared_count === 0) {
          await client.query(
            `UPDATE production_orders
             SET status = 'ready_for_dispatch', updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2 AND status NOT IN ('partially_dispatched','completed','on_hold')`,
            [insp.order_id, session.user.tenantId]
          );
        }

        return created;
      }
    );

    // Audit Log
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "DISPATCH_CLEARANCE_CREATED",
      entityType: "qc_dispatch_clearance",
      entityId: clearance.id,
      changes: {
        clearanceNumber: clearance.clearance_number,
        clearedQuantity: clearance.cleared_quantity,
        inspectionId,
      },
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
    });

    return NextResponse.json({ success: true, clearance }, { status: 201 });
  } catch (error: any) {
    if (error instanceof ClearanceRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("POST /api/dispatch/clearances error:", error);
    return NextResponse.json({ error: "Failed to create dispatch clearance" }, { status: 500 });
  }
}
