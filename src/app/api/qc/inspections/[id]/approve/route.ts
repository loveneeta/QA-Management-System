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
        `SELECT id, stage, order_id, order_item_id, product_id, department_id, status, inspected_quantity,
                accepted_quantity, rework_quantity, rejected_quantity, inspection_number,
                is_reinspection, rework_order_id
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
      const createdReworkIds: string[] = [];
      const createdRejectionIds: string[] = [];

      // 3. REINSPECTION WORKFLOW HANDLING:
      // If this is a reinspection for a rework order:
      if (insp.is_reinspection && insp.rework_order_id) {
        if (decision === "approved" && insp.rejected_quantity === 0 && insp.rework_quantity === 0) {
          // Reinspection Passed!
          await client.query(
            `UPDATE rework_orders
             SET rework_status = 'reinspection_passed',
                 updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [insp.rework_order_id, session.user.tenantId]
          );

          await client.query(
            `INSERT INTO rework_events (
              tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
            ) VALUES ($1, $2, 'awaiting_reinspection', 'reinspection_passed', $3, 'reinspection_passed', $4)`,
            [
              session.user.tenantId,
              insp.rework_order_id,
              session.user.userId,
              `Reinspection ${insp.inspection_number} passed: rework verified acceptable`,
            ]
          );
        } else if (decision === "rejected" || insp.rejected_quantity > 0) {
          // Reinspection Failed -> escalate to rejected
          await client.query(
            `UPDATE rework_orders
             SET rework_status = 'rejected',
                 updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [insp.rework_order_id, session.user.tenantId]
          );

          await client.query(
            `INSERT INTO rework_events (
              tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
            ) VALUES ($1, $2, 'awaiting_reinspection', 'rejected', $3, 'reinspection_rejected', $4)`,
            [
              session.user.tenantId,
              insp.rework_order_id,
              session.user.userId,
              `Reinspection ${insp.inspection_number} rejected: unit unrecoverable`,
            ]
          );
        } else {
          // Reinspection Failed -> Rework again
          await client.query(
            `UPDATE rework_orders
             SET rework_status = 'reinspection_failed',
                 updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [insp.rework_order_id, session.user.tenantId]
          );

          await client.query(
            `INSERT INTO rework_events (
              tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
            ) VALUES ($1, $2, 'awaiting_reinspection', 'reinspection_failed', $3, 'reinspection_failed', $4)`,
            [
              session.user.tenantId,
              insp.rework_order_id,
              session.user.userId,
              `Reinspection ${insp.inspection_number} failed: additional rework needed`,
            ]
          );
        }
      }

      // 4. AUTOMATED REWORK & REJECTION ORDER GENERATION:
      // If decision is rework_required or rejected, automatically generate dedicated records
      // for any unhandled defects
      const defectRes = await client.query(
        `SELECT id, defect_code, defect_category, severity, description, action_recommended, piece_number
         FROM qc_defects
         WHERE inspection_id = $1 AND tenant_id = $2`,
        [inspectionId, session.user.tenantId]
      );

      const year = new Date().getFullYear();

      for (const defect of defectRes.rows) {
        if (defect.action_recommended === "rework" || decision === "rework_required") {
          // Check if rework order already exists for this defect
          const existRes = await client.query(
            `SELECT id FROM rework_orders WHERE defect_id = $1 AND tenant_id = $2`,
            [defect.id, session.user.tenantId]
          );

          if (existRes.rows.length === 0) {
            const countRes = await client.query(
              `SELECT COUNT(*)::int as count FROM rework_orders WHERE tenant_id = $1 AND rework_number LIKE $2`,
              [session.user.tenantId, `RW-${year}-%`]
            );
            const seq = (countRes.rows[0].count + 1).toString().padStart(4, "0");
            const rwNumber = `RW-${year}-${seq}`;

            const rwInsert = await client.query(
              `INSERT INTO rework_orders (
                tenant_id, rework_number, original_inspection_id, defect_id,
                order_id, order_item_id, product_id, piece_number,
                defect_category, defect_description, affected_quantity, severity,
                department_id, rework_status, rework_notes
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, $11, $12, 'open', $13)
              RETURNING id`,
              [
                session.user.tenantId,
                rwNumber,
                inspectionId,
                defect.id,
                insp.order_id,
                insp.order_item_id,
                insp.product_id,
                defect.piece_number,
                defect.defect_category,
                defect.description,
                defect.severity,
                insp.department_id || null,
                `Auto-generated from inspection ${insp.inspection_number} approval (${decision})`,
              ]
            );

            const newRwId = rwInsert.rows[0].id;
            createdReworkIds.push(newRwId);

            await client.query(
              `INSERT INTO rework_events (
                tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
              ) VALUES ($1, $2, NULL, 'open', $3, 'created', $4)`,
              [
                session.user.tenantId,
                newRwId,
                session.user.userId,
                `Auto-created upon QC approval (${decision})`,
              ]
            );
          }
        } else if (defect.action_recommended === "scrap_reject" || decision === "rejected") {
          const existRej = await client.query(
            `SELECT id FROM qc_rejections WHERE defect_id = $1 AND tenant_id = $2`,
            [defect.id, session.user.tenantId]
          );

          if (existRej.rows.length === 0) {
            const countRej = await client.query(
              `SELECT COUNT(*)::int as count FROM qc_rejections WHERE tenant_id = $1 AND rejection_number LIKE $2`,
              [session.user.tenantId, `REJ-${year}-%`]
            );
            const seq = (countRej.rows[0].count + 1).toString().padStart(4, "0");
            const rejNumber = `REJ-${year}-${seq}`;

            const rejInsert = await client.query(
              `INSERT INTO qc_rejections (
                tenant_id, rejection_number, inspection_id, defect_id,
                order_id, order_item_id, product_id,
                quantity, reason, severity, disposition_status
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9, 'pending_disposition')
              RETURNING id`,
              [
                session.user.tenantId,
                rejNumber,
                inspectionId,
                defect.id,
                insp.order_id,
                insp.order_item_id,
                insp.product_id,
                defect.description || "Scrap/rejection recommended",
                defect.severity || "critical",
              ]
            );

            createdRejectionIds.push(rejInsert.rows[0].id);
          }
        }
      }

      // 5. STAGE-SPECIFIC CLEARANCE GATES:
      let dispatchClearanceId: string | null = null;
      let finalQcCleared = false;
      // If decision is approved and all 5 pieces passed (accepted_quantity == 5),
      // advance the order item to 'in_production' (Inline clearance granted!)
      if (insp.stage === "inline" && decision === "approved" && insp.accepted_quantity === insp.inspected_quantity) {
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
      } else if (insp.stage === "final") {
        // FINAL QC DISPATCH CLEARANCE GATE (PRD 8.4):
        // Only accepted pieces receive dispatch clearance. Rework and rejection remain blocked.
        if (decision === "approved" && insp.accepted_quantity > 0) {
          const year = new Date().getFullYear();
          const dspCount = await client.query(
            `SELECT COUNT(*)::int as count FROM qc_dispatch_clearances WHERE tenant_id = $1 AND clearance_number LIKE $2`,
            [session.user.tenantId, `DSP-${year}-%`]
          );
          const seq = (dspCount.rows[0].count + 1).toString().padStart(4, "0");
          const clearanceNumber = `DSP-${year}-${seq}`;

          const dspInsert = await client.query(
            `INSERT INTO qc_dispatch_clearances (
               tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
               approved_by, cleared_quantity, status, packaging_verified, labeling_verified,
               customer_requirements_verified, notes
             ) VALUES (
               $1, $2, $3, $4, $5, $6,
               $7, $8, 'eligible', true, true,
               true, $9
             ) RETURNING id`,
            [
              session.user.tenantId,
              clearanceNumber,
              inspectionId,
              insp.order_id,
              insp.order_item_id,
              insp.product_id,
              session.user.userId,
              insp.accepted_quantity,
              notes || `Generated upon Final QC approval (${insp.inspection_number})`,
            ]
          );
          dispatchClearanceId = dspInsert.rows[0].id;

          // Update final_qc_cleared_quantity on production order item
          await client.query(
            `UPDATE production_order_items
             SET final_qc_cleared_quantity = final_qc_cleared_quantity + $1
             WHERE id = $2 AND tenant_id = $3`,
            [insp.accepted_quantity, insp.order_item_id, session.user.tenantId]
          );

          // Check if all items in the order have cleared Final QC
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
               WHERE id = $1 AND tenant_id = $2`,
              [insp.order_id, session.user.tenantId]
            );
          }

          finalQcCleared = true;
        }
      }

      return {
        inspection: approvedInsp,
        inlineCleared,
        finalQcCleared,
        dispatchClearanceId,
        orderId: insp.order_id,
        orderItemId: insp.order_item_id,
        createdReworkIds,
        createdRejectionIds,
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
