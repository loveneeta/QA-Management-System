import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";
import { getOrderLineProgress } from "@/lib/manufacturing";

const approvalSchema = z.object({
  decision: z.enum(["approved", "rework_required", "rejected"]),
  notes: z.string().max(4000).optional(),
  packagingVerified: z.boolean().optional(),
  labelingVerified: z.boolean().optional(),
  customerRequirementsVerified: z.boolean().optional(),
});

class ApprovalRuleError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const APPROVABLE_STATUSES = new Set(["submitted", "under_review", "completed"]);

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspection ID." }, { status: 400 });
  }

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

  const { decision, notes, packagingVerified, labelingVerified, customerRequirementsVerified } = parsed.data;
  const tenantId = session.user.tenantId;

  let approvalResult;
  try {
    approvalResult = await withTenantContext(
      {
        tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Fetch inspection with FOR UPDATE lock to prevent concurrent double-approval
        const inspRes = await client.query(
          `SELECT id, stage, order_id, order_item_id, product_id, department_id, inspector_id,
                  status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
                  inspection_number, is_reinspection, rework_order_id
           FROM qc_inspections
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [inspectionId, tenantId]
        );

        if (inspRes.rows.length === 0) {
          throw new ApprovalRuleError("Inspection not found in this company.", 404);
        }
        const insp = inspRes.rows[0];
        if (insp.stage === "final" && decision === "approved" &&
            !(packagingVerified && labelingVerified && customerRequirementsVerified)) {
          throw new ApprovalRuleError("Confirm packaging, labeling and customer requirements before issuing clearance.", 400);
        }
        if (insp.stage === "final" && decision === "approved") {
          const progress=await getOrderLineProgress(client,tenantId,insp.order_item_id);
          if (progress && progress.next < progress.steps.indexOf("final"))
            throw new ApprovalRuleError("Complete the preceding manufacturing QC checks before approving Final QC.",409);
        }

        // 2. BUG-006 FIX: Enforce valid state transitions & prevent duplicate approval
        if (["approved", "rework_required", "rejected"].includes(insp.status)) {
          throw new ApprovalRuleError(
            `Conflict: Inspection ${insp.inspection_number} has already been decided (${insp.status}). Use the amendment workflow for corrections.`,
            409
          );
        }

        if (!APPROVABLE_STATUSES.has(insp.status)) {
          throw new ApprovalRuleError(
            `Invalid state transition: Cannot decide inspection in '${insp.status}' state. Submit the inspection first.`,
            400
          );
        }

        // 3. BUG-006 FIX: Segregation of Duties — prevent self-approval
        if (insp.inspector_id === session.user.userId) {
          await recordAuditEvent({
            tenantId,
            userId: session.user.userId,
            actorRole: session.user.roleId,
            action: "INSPECTION_SELF_APPROVAL_BLOCKED",
            entityType: "qc_inspection",
            entityId: inspectionId,
            changes: { decision, inspectionNumber: insp.inspection_number },
            ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
          }).catch(() => {});

          throw new ApprovalRuleError(
            "Forbidden: Segregation of duties violation — the inspector who recorded this inspection cannot approve or decide it.",
            403
          );
        }

        // 4. Verify quantity invariant before final approval / dispatch clearance
        const qtySum =
          Number(insp.accepted_quantity) +
          Number(insp.rework_quantity) +
          Number(insp.rejected_quantity);
        if (qtySum !== Number(insp.inspected_quantity)) {
          throw new ApprovalRuleError(
            `Quantity invariant violation: accepted (${insp.accepted_quantity}) + rework (${insp.rework_quantity}) + rejected (${insp.rejected_quantity}) != inspected (${insp.inspected_quantity}).`,
            400
          );
        }

        // 5. Update inspection approval status
        const updatedInspRes = await client.query(
          `UPDATE qc_inspections
           SET status = $1,
               approved_at = NOW(),
               approved_by = $2,
               notes = COALESCE($3, notes),
               updated_at = NOW()
           WHERE id = $4 AND tenant_id = $5
           RETURNING id, inspection_number, status, approved_at, approved_by`,
          [decision, session.user.userId, notes || null, inspectionId, tenantId]
        );
        const approvedInsp = updatedInspRes.rows[0];

        let inlineCleared = false;
        const createdReworkIds: string[] = [];
        const createdRejectionIds: string[] = [];

        // 6. REINSPECTION WORKFLOW HANDLING
        if (insp.is_reinspection && insp.rework_order_id) {
          if (decision === "approved" && insp.rejected_quantity === 0 && insp.rework_quantity === 0) {
            await client.query(
              `UPDATE rework_orders
               SET rework_status = 'reinspection_passed',
                   updated_at = NOW()
               WHERE id = $1 AND tenant_id = $2`,
              [insp.rework_order_id, tenantId]
            );

            await client.query(
              `INSERT INTO rework_events (
                tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
              ) VALUES ($1, $2, 'awaiting_reinspection', 'reinspection_passed', $3, 'reinspection_passed', $4)`,
              [
                tenantId,
                insp.rework_order_id,
                session.user.userId,
                `Reinspection ${insp.inspection_number} passed: rework verified acceptable`,
              ]
            );
          } else if (decision === "rejected" || insp.rejected_quantity > 0) {
            await client.query(
              `UPDATE rework_orders
               SET rework_status = 'rejected',
                   updated_at = NOW()
               WHERE id = $1 AND tenant_id = $2`,
              [insp.rework_order_id, tenantId]
            );

            await client.query(
              `INSERT INTO rework_events (
                tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
              ) VALUES ($1, $2, 'awaiting_reinspection', 'rejected', $3, 'reinspection_rejected', $4)`,
              [
                tenantId,
                insp.rework_order_id,
                session.user.userId,
                `Reinspection ${insp.inspection_number} rejected: unit unrecoverable`,
              ]
            );
          } else {
            await client.query(
              `UPDATE rework_orders
               SET rework_status = 'reinspection_failed',
                   updated_at = NOW()
               WHERE id = $1 AND tenant_id = $2`,
              [insp.rework_order_id, tenantId]
            );

            await client.query(
              `INSERT INTO rework_events (
                tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
              ) VALUES ($1, $2, 'awaiting_reinspection', 'reinspection_failed', $3, 'reinspection_failed', $4)`,
              [
                tenantId,
                insp.rework_order_id,
                session.user.userId,
                `Reinspection ${insp.inspection_number} failed: additional rework needed`,
              ]
            );
          }
        }

        // 7. AUTOMATED REWORK & REJECTION ORDER GENERATION
        const defectRes = await client.query(
          `SELECT id, defect_code, defect_category, severity, description, action_recommended, piece_number
           FROM qc_defects
           WHERE inspection_id = $1 AND tenant_id = $2`,
          [inspectionId, tenantId]
        );

        const year = new Date().getFullYear();

        for (const defect of defectRes.rows) {
          if (defect.action_recommended === "rework" || decision === "rework_required") {
            const existRes = await client.query(
              `SELECT id FROM rework_orders WHERE defect_id = $1 AND tenant_id = $2`,
              [defect.id, tenantId]
            );

            if (existRes.rows.length === 0) {
              await lockNumberSequence(client, tenantId, "rework");
              const countRes = await client.query(
                `SELECT COALESCE(MAX(substring(rework_number from '([0-9]+)$')::bigint),0)::text as count FROM rework_orders WHERE tenant_id = $1 AND rework_number LIKE $2`,
                [tenantId, `RW-${year}-%`]
              );
              const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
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
                  tenantId,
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
                  tenantId,
                  newRwId,
                  session.user.userId,
                  `Auto-created upon QC approval (${decision})`,
                ]
              );
            }
          } else if (defect.action_recommended === "scrap_reject" || decision === "rejected") {
            const existRej = await client.query(
              `SELECT id FROM qc_rejections WHERE defect_id = $1 AND tenant_id = $2`,
              [defect.id, tenantId]
            );

            if (existRej.rows.length === 0) {
              await lockNumberSequence(client, tenantId, "rejections");
              const countRej = await client.query(
                `SELECT COALESCE(MAX(substring(rejection_number from '([0-9]+)$')::bigint),0)::text as count FROM qc_rejections WHERE tenant_id = $1 AND rejection_number LIKE $2`,
                [tenantId, `REJ-${year}-%`]
              );
              const seq = (Number(countRej.rows[0].count) + 1).toString().padStart(4, "0");
              const rejNumber = `REJ-${year}-${seq}`;

              const rejInsert = await client.query(
                `INSERT INTO qc_rejections (
                  tenant_id, rejection_number, inspection_id, defect_id,
                  order_id, order_item_id, product_id,
                  quantity, reason, severity, disposition_status
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9, 'pending_disposition')
                RETURNING id`,
                [
                  tenantId,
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

        // 8. STAGE-SPECIFIC CLEARANCE GATES
        let dispatchClearanceId: string | null = null;
        let finalQcCleared = false;

        if (
          ["inline", "raw_material", "component", "white_goods"].includes(insp.stage) &&
          decision === "approved" &&
          insp.accepted_quantity === insp.inspected_quantity
        ) {
          await client.query(
            `UPDATE production_order_items
             SET status = 'in_production'
             WHERE id = $1 AND tenant_id = $2`,
            [insp.order_item_id, tenantId]
          );

          await client.query(
            `UPDATE production_orders
             SET status = 'in_production', updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [insp.order_id, tenantId]
          );

          inlineCleared = true;
        } else if (insp.stage === "final") {
          if (decision === "approved" && insp.accepted_quantity > 0) {
            await lockNumberSequence(client, tenantId, "clearances");
            const dspCount = await client.query(
              `SELECT COALESCE(MAX(substring(clearance_number from '([0-9]+)$')::bigint),0)::text as count FROM qc_dispatch_clearances WHERE tenant_id = $1 AND clearance_number LIKE $2`,
              [tenantId, `DSP-${year}-%`]
            );
            const seq = (Number(dspCount.rows[0].count) + 1).toString().padStart(4, "0");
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
                tenantId,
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

            await client.query(
              `UPDATE production_order_items
               SET final_qc_cleared_quantity = final_qc_cleared_quantity + $1
               WHERE id = $2 AND tenant_id = $3`,
              [insp.accepted_quantity, insp.order_item_id, tenantId]
            );

            const orderCheck = await client.query(
              `SELECT COUNT(*)::int as uncleared_count
               FROM production_order_items
               WHERE order_id = $1 AND tenant_id = $2 AND final_qc_cleared_quantity < ordered_quantity`,
              [insp.order_id, tenantId]
            );

            if (orderCheck.rows[0].uncleared_count === 0) {
              await client.query(
                `UPDATE production_orders
                 SET status = 'ready_for_dispatch', updated_at = NOW()
                 WHERE id = $1 AND tenant_id = $2`,
                [insp.order_id, tenantId]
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
  } catch (err) {
    if (err instanceof ApprovalRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }

  await recordAuditEvent({
    tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "INSPECTION_APPROVED",
    entityType: "qc_inspection",
    entityId: inspectionId,
    changes: { decision, notes },
    ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1",
  });

  if (approvalResult.inlineCleared) {
    await recordAuditEvent({
      tenantId,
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
      ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1",
    });
  }

  return NextResponse.json({ success: true, ...approvalResult });
}
