import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const approvalSchema = z.object({
  decision: z.enum(["approved", "rework_required", "rejected"]),
  notes: z.string().optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // SEGREGATION OF DUTIES: Must have permission qc:approve (QA Inspector strictly denied)
  if (!hasPermission(session.user.roleId, "qc:approve") && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: Only QA Managers can approve inspection outcomes and grant clearance." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = approvalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { decision, notes } = parsed.data;

  const approvalResult = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Fetch inspection
      const inspRes = await client.query(
        `SELECT id, order_id, order_item_id, status, inspected_quantity,
                accepted_quantity, rework_quantity, rejected_quantity, inspection_number
         FROM qc_inspections
         WHERE id = $1 AND tenant_id = $2`,
        [inspectionId, session.user.tenantId]
      );

      if (inspRes.rows.length === 0) {
        throw new Error("Inspection not found in this company.");
      }
      const insp = inspRes.rows[0];

      // 2. Update inspection approval status
      const updatedInspRes = await client.query(
        `UPDATE qc_inspections
         SET status = $1,
             approved_at = NOW(),
             approved_by = $2,
             notes = COALESCE($3, notes),
             updated_at = NOW()
         WHERE id = $4 AND tenant_id = $5
         RETURNING id, inspection_number, status, approved_at, approved_by`,
        [decision, session.user.userId, notes || null, inspectionId, session.user.tenantId]
      );
      const approvedInsp = updatedInspRes.rows[0];

      let inlineCleared = false;

      // 3. FIRST-5 INLINE QC CLEARANCE GATE:
      // If decision is approved and all 5 pieces passed (accepted_quantity == 5),
      // advance the order item to 'in_production' (Inline clearance granted!)
      if (decision === "approved" && insp.accepted_quantity === insp.inspected_quantity) {
        await client.query(
          `UPDATE production_order_items
           SET status = 'in_production'
           WHERE id = $1 AND tenant_id = $2`,
          [insp.order_item_id, session.user.tenantId]
        );

        // Advance parent order status to 'in_production'
        await client.query(
          `UPDATE production_orders
           SET status = 'in_production', updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [insp.order_id, session.user.tenantId]
        );

        inlineCleared = true;
      }

      return {
        inspection: approvedInsp,
        inlineCleared,
        orderId: insp.order_id,
        orderItemId: insp.order_item_id,
      };
    }
  );

  // Audit event for approval
  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "INSPECTION_APPROVED",
    entityType: "qc_inspection",
    entityId: inspectionId,
    changes: { decision, notes },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  // Audit event for First-5 Inline QC clearance if cleared
  if (approvalResult.inlineCleared) {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "INLINE_QC_CLEARED",
      entityType: "production_order_item",
      entityId: approvalResult.orderItemId,
      changes: {
        inspectionId,
        orderId: approvalResult.orderId,
        status: "in_production",
        rule: "first_5_cleared",
      },
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
    });
  }

  return NextResponse.json({ success: true, ...approvalResult });
}
