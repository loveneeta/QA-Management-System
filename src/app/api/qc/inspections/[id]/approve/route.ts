import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from "@/lib/auth/esignature";
import { lockNumberSequence } from "@/lib/db/number-sequence";
import { getOrderLineProgress } from "@/lib/manufacturing";
import type { AcceptancePlan } from "@/lib/qc/acceptance";
import { sampleResult } from "@/lib/qc/acceptance-db";
import { tell } from "@/lib/notify";
import { advanceRoute, packingAhead } from "@/lib/qc/route-progress";
import { loadLineProcess } from "@/lib/qc/line-process-db";
import { invalidateTenantAggregate } from "@/lib/quality/cache";

const approvalSchema = z.object({
  decision: z.enum(["approved", "rework_required", "rejected"]),
  notes: z.string().trim().max(4000).optional(),
  password: z.string().max(200).optional(),
  packagingVerified: z.boolean().optional(),
  labelingVerified: z.boolean().optional(),
  customerRequirementsVerified: z.boolean().optional(),
});

const DECISION_MEANING = {
  approved: "Approved the inspection result",
  rework_required: "Sent the inspection for rework",
  rejected: "Rejected the inspected quantity",
} as const;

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

  const { decision, notes, password, packagingVerified, labelingVerified, customerRequirementsVerified } = parsed.data;
  const tenantId = session.user.tenantId;
  if (decision !== "approved" && !notes) {
    return NextResponse.json({ error: "Add a reason when you send an inspection for rework or reject it." }, { status: 400 });
  }

  let approvalResult;
  try {
    const signature = await confirmSigner(req, { tenantId, userId: session.user.userId, roleId: session.user.roleId }, password);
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
                  inspection_number, is_reinspection, rework_order_id, quality_requirements->'acceptance' AS acceptance
           FROM qc_inspections
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [inspectionId, tenantId]
        );

        if (inspRes.rows.length === 0) {
          throw new ApprovalRuleError("Inspection not found in this company.", 404);
        }
        const insp = inspRes.rows[0];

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

        // Packing that still lies ahead is confirmed by its own step, not promised here.
        const packLater = insp.stage === "final" && await packingAhead(client, tenantId, insp.order_item_id);
        if (insp.stage === "final" && decision === "approved" && !(customerRequirementsVerified && (packLater || (packagingVerified && labelingVerified)))) {
          throw new ApprovalRuleError(packLater ? "Confirm the customer requirements before issuing clearance." : "Confirm packaging, labeling and customer requirements before issuing clearance.", 400);
        }
        if (decision === "approved") {
          const order = (await client.query("SELECT order_number,status FROM production_orders WHERE tenant_id=$1 AND id=$2", [tenantId, insp.order_id])).rows[0];
          if (order.status === "cancelled") throw new ApprovalRuleError(`Order ${order.order_number} is cancelled.`, 409);
        }
        if (insp.stage === "final" && decision === "approved") {
          const progress=await getOrderLineProgress(client,tenantId,insp.order_item_id);
          if (progress && progress.next < progress.steps.indexOf("final"))
            throw new ApprovalRuleError("Complete the preceding manufacturing QC checks before approving Final QC.",409);
          const { inline, midline } = await loadLineProcess(client, tenantId, insp.order_item_id);
          const unsettled = [inline, midline].find((gate) => ["inspecting", "awaiting_decision", "rework", "repeat"].includes(gate.status));
          if (unsettled) throw new ApprovalRuleError(`Settle ${unsettled.inspectionNumber} first. It still has open checks, rework or a failed result.`, 409);
        }
        if (["inline", "midline"].includes(insp.stage) && decision === "approved" && insp.accepted_quantity !== insp.inspected_quantity) {
          throw new ApprovalRuleError("Some pieces were not accepted. Send them for rework or reject the inspection.", 409);
        }

        const plan = (insp.acceptance || null) as AcceptancePlan | null;
        if (plan && decision === "approved") {
          const sample = await sampleResult(client, tenantId, inspectionId, plan);
          if (!sample.passed) throw new ApprovalRuleError(`This sample is over its limit for ${sample.over.join(" and ")} defects, so the lot cannot be accepted. Send it for rework or reject it.`, 409);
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
        await recordSignature(client, tenantId, signature, {
          entityType: "qc_inspection", entityId: inspectionId, meaning: DECISION_MEANING[decision], reason: notes,
        });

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

        // A reinspection continues its own rework order, so it never opens a second one for the same piece.
        // A piece marked as scrap goes to the rejection register only.
        const reworkDefects = decision === "rejected" || insp.is_reinspection ? [] : defectRes.rows.filter(
          (d) => d.action_recommended === "rework" || (decision === "rework_required" && d.action_recommended !== "scrap_reject")
        );
        const rejectionDefects = defectRes.rows.filter(
          (d) => decision === "rejected" || d.action_recommended === "scrap_reject"
        );

        for (let i = 0; i < reworkDefects.length; i++) {
          const defect = reworkDefects[i];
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
            const rwQty = reworkDefects.length === 1 && Number(insp.rework_quantity) > 0
              ? Number(insp.rework_quantity)
              : 1;

            const rwInsert = await client.query(
              `INSERT INTO rework_orders (
                tenant_id, rework_number, original_inspection_id, defect_id,
                order_id, order_item_id, product_id, piece_number,
                defect_category, defect_description, affected_quantity, severity,
                department_id, rework_status, rework_notes
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $14, $11, $12, 'open', $13)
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
                rwQty,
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
        }

        if (reworkDefects.length === 0 && !insp.is_reinspection && decision !== "rejected" && Number(insp.rework_quantity) > 0) {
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
            ) VALUES ($1, $2, $3, NULL, $4, $5, $6, NULL, 'general', $7, $8, 'major', $9, 'open', $10)
            RETURNING id`,
            [
              tenantId,
              rwNumber,
              inspectionId,
              insp.order_id,
              insp.order_item_id,
              insp.product_id,
              notes || `Rework required from inspection ${insp.inspection_number}`,
              Number(insp.rework_quantity),
              insp.department_id || null,
              `Auto-generated from inspection ${insp.inspection_number} decision (${decision})`,
            ]
          );
          createdReworkIds.push(rwInsert.rows[0].id);
          await client.query(
            `INSERT INTO rework_events (
              tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
            ) VALUES ($1, $2, NULL, 'open', $3, 'created', $4)`,
            [tenantId, rwInsert.rows[0].id, session.user.userId, `Auto-created upon QC decision (${decision})`]
          );
        }

        for (let i = 0; i < rejectionDefects.length; i++) {
          const defect = rejectionDefects[i];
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
            const rejQty = rejectionDefects.length === 1 && Number(insp.rejected_quantity) > 0
              ? Number(insp.rejected_quantity)
              : 1;

            const rejInsert = await client.query(
              `INSERT INTO qc_rejections (
                tenant_id, rejection_number, inspection_id, defect_id,
                order_id, order_item_id, product_id,
                quantity, reason, severity, disposition_status, piece_number
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending_disposition', $11)
              RETURNING id`,
              [
                tenantId,
                rejNumber,
                inspectionId,
                defect.id,
                insp.order_id,
                insp.order_item_id,
                insp.product_id,
                rejQty,
                defect.description || "Scrap/rejection recommended",
                defect.severity || "critical",
                defect.piece_number,
              ]
            );

            createdRejectionIds.push(rejInsert.rows[0].id);
          }
        }

        if (rejectionDefects.length === 0 && Number(insp.rejected_quantity) > 0) {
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
            ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8, 'critical', 'pending_disposition')
            RETURNING id`,
            [
              tenantId,
              rejNumber,
              inspectionId,
              insp.order_id,
              insp.order_item_id,
              insp.product_id,
              Number(insp.rejected_quantity),
              notes || `Rejected upon inspection ${insp.inspection_number}`,
            ]
          );
          createdRejectionIds.push(rejInsert.rows[0].id);
        }

        // 8. STAGE-SPECIFIC CLEARANCE GATES
        let dispatchClearanceId: string | null = null;
        let finalQcCleared = false;

        if (insp.stage === "inline") {
          // Production is released only when the first pieces are all good, counting every repair and reinspection.
          const line = await loadLineProcess(client, tenantId, insp.order_item_id);
          inlineCleared = line.inline.status === "passed";
          if (inlineCleared) {
            await client.query("UPDATE production_order_items SET status='in_production' WHERE id=$1 AND tenant_id=$2 AND status='pending_inline_qc'",
              [insp.order_item_id, tenantId]);
            await client.query("UPDATE production_orders SET status='in_production',updated_at=NOW() WHERE id=$1 AND tenant_id=$2 AND status='pending_inline_qc'",
              [insp.order_id, tenantId]);
          }
        } else if (insp.stage === "final") {
          // A passed sample accepts its whole lot, apart from the bad pieces that were found.
          const clears = plan ? plan.lotSize - insp.rework_quantity - insp.rejected_quantity : insp.accepted_quantity;
          // A piece with two repairs is ready only after both have passed.
          const waiting = insp.is_reinspection && insp.rework_order_id && (await client.query(`SELECT 1 FROM rework_orders mine JOIN rework_orders other
              ON other.tenant_id=mine.tenant_id AND other.original_inspection_id=mine.original_inspection_id AND other.piece_number=mine.piece_number AND other.id<>mine.id
            WHERE mine.tenant_id=$1 AND mine.id=$2 AND other.rework_status NOT IN ('closed','reinspection_passed') LIMIT 1`, [tenantId, insp.rework_order_id])).rowCount;
          if (decision === "approved" && clears > 0 && !waiting) {
            // Lock the line, then make sure clearing these pieces does not exceed the order.
            const line = (await client.query("SELECT ordered_quantity,final_qc_cleared_quantity FROM production_order_items WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
              [insp.order_item_id, tenantId])).rows[0];
            const room = line.ordered_quantity - line.final_qc_cleared_quantity;
            if (clears > room) throw new ApprovalRuleError(`This would clear more than was ordered. ${room} of ${line.ordered_quantity} pieces are still to be cleared.`, 409);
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
                 $7, $8, 'eligible', $10, $10,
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
                clears,
                notes || `Generated upon Final QC approval (${insp.inspection_number})`,
                !packLater,
              ]
            );
            dispatchClearanceId = dspInsert.rows[0].id;

            await client.query(
              `UPDATE production_order_items
               SET final_qc_cleared_quantity = final_qc_cleared_quantity + $1
               WHERE id = $2 AND tenant_id = $3`,
              [clears, insp.order_item_id, tenantId]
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
                 WHERE id = $1 AND tenant_id = $2 AND status NOT IN ('partially_dispatched','completed','on_hold')`,
                [insp.order_id, tenantId]
              );
            }

            finalQcCleared = true;
          }
        }

        const routeSteps = await advanceRoute(client, tenantId, insp.order_item_id, session.user.userId);
        const outcome = decision === "approved" ? "approved" : decision === "rework_required" ? "sent for rework" : "rejected";
        await tell(client, tenantId, session.user.userId, { users: [insp.inspector_id] }, `${insp.inspection_number} was ${outcome}${notes && decision !== "approved" ? `: ${notes.slice(0, 120)}` : "."}`, { type: "inspection", id: inspectionId }, decision);
        if (insp.stage === "inline" && decision === "approved") await tell(client, tenantId, session.user.userId, { roles: ["PRODUCTION_SUPERVISOR"], users: (await client.query("SELECT assigned_to FROM production_stage_tasks WHERE tenant_id=$1 AND order_item_id=$2", [tenantId, insp.order_item_id])).rows.map((r) => r.assigned_to) },
          `${insp.inspection_number} passed. Production can run on this line.`, { type: "order", id: insp.order_id }, `inline:${inspectionId}`);
        if (finalQcCleared) await tell(client, tenantId, session.user.userId, { users: (await client.query("SELECT assigned_to FROM production_stage_tasks WHERE tenant_id=$1 AND order_item_id=$2 AND stage='dispatch'", [tenantId, insp.order_item_id])).rows.map((r) => r.assigned_to) },
          `Pieces from ${insp.inspection_number} are cleared${packLater ? " and can ship once packing is checked" : " and can ship"}.`, { type: "clearance", id: dispatchClearanceId! }, "cleared");

        return {
          routeSteps,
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
    if (err instanceof SignatureError) {
      return NextResponse.json(signatureErrorBody(err), { status: err.status });
    }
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

  invalidateTenantAggregate(tenantId, ["trends", "analytics", "productRates"]);
  return NextResponse.json({ success: true, ...approvalResult });
}
