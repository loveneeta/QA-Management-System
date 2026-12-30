import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { confirmSigner, recordSignature, SignatureError, signatureErrorBody } from "@/lib/auth/esignature";

const requestSchema = z.object({
  action: z.literal("request"),
  reason: z.string().trim().min(10).max(2000),
  proposedChanges: z.object({
    acceptedQuantity: z.number().int().min(0).max(10000).optional(),
    reworkQuantity: z.number().int().min(0).max(10000).optional(),
    rejectedQuantity: z.number().int().min(0).max(10000).optional(),
    notes: z.string().max(4000).optional(),
  }),
});

const decideSchema = z.object({
  action: z.literal("decide"),
  amendmentId: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  decisionNotes: z.string().trim().min(3).max(2000),
  password: z.string().max(200).optional(),
});

const amendmentInputSchema = z.discriminatedUnion("action", [requestSchema, decideSchema]);

class AmendmentError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspection ID." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const canRead =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "qc:read_assigned") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");
  if (!canRead) {
    return NextResponse.json({ error: "Forbidden: Insufficient permissions." }, { status: 403 });
  }

  const amendments = await withTenantContext(
    { tenantId: session.user.tenantId, userId: session.user.userId, isSuperAdmin: session.user.isSuperAdmin },
    async (client) => {
      const res = await client.query(
        `SELECT a.*, req.full_name AS requested_by_name, dec.full_name AS decided_by_name
         FROM qc_inspection_amendments a
         JOIN users req ON req.id = a.requested_by
         LEFT JOIN users dec ON dec.id = a.decided_by
         WHERE a.tenant_id = $1 AND a.inspection_id = $2
         ORDER BY a.version_number DESC`,
        [session.user.tenantId, inspectionId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, amendments });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: inspectionId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspection ID." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = amendmentInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const tenantId = session.user.tenantId;
  const input = parsed.data;

  try {
    if (input.action === "request") {
      const canRequest =
        session.user.isSuperAdmin ||
        hasPermission(session.user.roleId, "qc:update_all") ||
        hasPermission(session.user.roleId, "qc:update_assigned") ||
        hasPermission(session.user.roleId, "qc:approve");
      if (!canRequest) {
        return NextResponse.json({ error: "Forbidden: Insufficient permissions to request an amendment." }, { status: 403 });
      }

      const created = await withTenantContext(
        { tenantId, userId: session.user.userId, isSuperAdmin: session.user.isSuperAdmin },
        async (client) => {
          const inspRes = await client.query(
            `SELECT id, inspection_number, stage, status, inspected_quantity,
                    accepted_quantity, rework_quantity, rejected_quantity, notes,
                    inspector_id, approved_by, approved_at, submitted_at, quality_requirements ? 'acceptance' AS sampled
             FROM qc_inspections
             WHERE tenant_id = $1 AND id = $2
             FOR UPDATE`,
            [tenantId, inspectionId]
          );
          if (inspRes.rows.length === 0) {
            throw new AmendmentError("Inspection not found.", 404);
          }
          const insp = inspRes.rows[0];

          if (["draft", "in_progress"].includes(insp.status)) {
            throw new AmendmentError("Draft/in-progress inspections can be edited directly without an amendment.", 400);
          }

          const prop = input.proposedChanges;
          const nextAcc = prop.acceptedQuantity ?? insp.accepted_quantity;
          const nextRwk = prop.reworkQuantity ?? insp.rework_quantity;
          const nextRej = prop.rejectedQuantity ?? insp.rejected_quantity;
          if (insp.sampled && (nextAcc !== insp.accepted_quantity || nextRwk !== insp.rework_quantity || nextRej !== insp.rejected_quantity))
            throw new AmendmentError("The counts of a lot sample decide the whole lot, so they cannot be amended. Record a new Final QC instead.", 409);
          if (nextAcc + nextRwk + nextRej !== insp.inspected_quantity) {
            throw new AmendmentError(
              `Proposed quantities (${nextAcc} + ${nextRwk} + ${nextRej}) must equal inspected quantity (${insp.inspected_quantity}).`,
              400
            );
          }

          // Compute impact on downstream dispatch clearances, shipments, rework, rejections
          const clearancesRes = await client.query(
            `SELECT id, clearance_number, cleared_quantity, dispatched_quantity, status
             FROM qc_dispatch_clearances WHERE tenant_id = $1 AND inspection_id = $2`,
            [tenantId, inspectionId]
          );
          const reworkRes = await client.query(
            `SELECT id, rework_number, rework_status FROM rework_orders WHERE tenant_id = $1 AND original_inspection_id = $2`,
            [tenantId, inspectionId]
          );
          const rejectionRes = await client.query(
            `SELECT id, rejection_number, quantity, disposition_status FROM qc_rejections WHERE tenant_id = $1 AND inspection_id = $2`,
            [tenantId, inspectionId]
          );

          const totalDispatched = clearancesRes.rows.reduce(
            (sum, r) => sum + Number(r.dispatched_quantity || 0),
            0
          );
          const impactAssessment = {
            hasDispatchClearances: clearancesRes.rows.length > 0,
            totalDispatched,
            clearances: clearancesRes.rows,
            reworkOrders: reworkRes.rows,
            rejections: rejectionRes.rows,
            exceedsDispatchedConstraint: nextAcc < totalDispatched,
          };

          const verRes = await client.query(
            `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
             FROM qc_inspection_amendments WHERE tenant_id = $1 AND inspection_id = $2`,
            [tenantId, inspectionId]
          );
          const nextVersion = verRes.rows[0].max_ver + 1;

          const insertRes = await client.query(
            `INSERT INTO qc_inspection_amendments (
               tenant_id, inspection_id, version_number, requested_by, reason,
               original_snapshot, proposed_changes, impact_assessment, status
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
             RETURNING *`,
            [
              tenantId,
              inspectionId,
              nextVersion,
              session.user.userId,
              input.reason,
              JSON.stringify(insp),
              JSON.stringify(input.proposedChanges),
              JSON.stringify(impactAssessment),
            ]
          );
          return insertRes.rows[0];
        }
      );

      await recordAuditEvent({
        tenantId,
        userId: session.user.userId,
        actorRole: session.user.roleId,
        action: "INSPECTION_AMENDMENT_REQUESTED",
        entityType: "qc_inspection_amendment",
        entityId: created.id,
        changes: {
          inspectionId,
          versionNumber: created.version_number,
          reason: input.reason,
          proposedChanges: input.proposedChanges,
        },
      });

      return NextResponse.json({ success: true, amendment: created }, { status: 201 });
    } else {
      // Decide amendment (approve or reject) — requires qc:approve and strict SoD
      if (!hasPermission(session.user.roleId, "qc:approve") && !session.user.isSuperAdmin) {
        return NextResponse.json(
          { error: "Forbidden: Only QA Managers can approve or reject inspection amendments." },
          { status: 403 }
        );
      }

      const signature = await confirmSigner(req, { tenantId, userId: session.user.userId, roleId: session.user.roleId }, input.password);

      const decided = await withTenantContext(
        { tenantId, userId: session.user.userId, isSuperAdmin: session.user.isSuperAdmin },
        async (client) => {
          const amRes = await client.query(
            `SELECT * FROM qc_inspection_amendments
             WHERE tenant_id = $1 AND inspection_id = $2 AND id = $3
             FOR UPDATE`,
            [tenantId, inspectionId, input.amendmentId]
          );
          if (amRes.rows.length === 0) {
            throw new AmendmentError("Amendment request not found.", 404);
          }
          const amendment = amRes.rows[0];

          if (amendment.status !== "pending") {
            throw new AmendmentError(`Conflict: Amendment already decided (${amendment.status}).`, 409);
          }

          // Segregation of duties: requester cannot approve/reject their own amendment
          if (amendment.requested_by === session.user.userId) {
            throw new AmendmentError(
              "Forbidden: Segregation of duties violation — requester cannot decide their own amendment.",
              403
            );
          }

          if (input.decision === "approved") {
            const impact = amendment.impact_assessment || {};
            if (impact.exceedsDispatchedConstraint) {
              throw new AmendmentError(
                "Amendment blocked: Proposed accepted quantity is below already dispatched quantity. Reconcile shipments first.",
                409
              );
            }
          }

          const updRes = await client.query(
            `UPDATE qc_inspection_amendments
             SET status = $1, decided_by = $2, decided_at = NOW(), decision_notes = $3
             WHERE tenant_id = $4 AND id = $5
             RETURNING *`,
            [input.decision, session.user.userId, input.decisionNotes, tenantId, amendment.id]
          );
          await recordSignature(client, tenantId, signature, {
            entityType: "qc_inspection_amendment", entityId: amendment.id,
            meaning: input.decision === "approved" ? "Approved the inspection amendment" : "Rejected the inspection amendment",
            reason: input.decisionNotes,
          });
          return updRes.rows[0];
        }
      );

      await recordAuditEvent({
        tenantId,
        userId: session.user.userId,
        actorRole: session.user.roleId,
        action: input.decision === "approved" ? "INSPECTION_AMENDMENT_APPROVED" : "INSPECTION_AMENDMENT_REJECTED",
        entityType: "qc_inspection_amendment",
        entityId: decided.id,
        changes: {
          inspectionId,
          versionNumber: decided.version_number,
          decision: input.decision,
          decisionNotes: input.decisionNotes,
          note: "Original qc_inspections row remains immutable; amendment recorded in version history.",
        },
      });

      return NextResponse.json({ success: true, amendment: decided });
    }
  } catch (err) {
    if (err instanceof SignatureError) {
      return NextResponse.json(signatureErrorBody(err), { status: err.status });
    }
    if (err instanceof AmendmentError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
