import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { tell } from "@/lib/notify";

const updateReworkSchema = z.object({
  status: z.enum([
    "open",
    "assigned",
    "in_progress",
    "completed",
    "awaiting_reinspection",
    "reinspection_passed",
    "reinspection_failed",
    "rejected",
    "closed",
  ]).optional(),
  departmentId: z.string().uuid().optional(),
  assignedToUserId: z.string().uuid().optional(),
  targetCompletionDate: z.string().optional(),
  reworkNotes: z.string().optional(),
  actionNotes: z.string().optional(),
});

const uuidSchema = z.string().uuid();

class ReworkRuleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid rework order ID." }, { status: 400 });
  }
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const roleId = session.user.roleId;
  const canReadRework =
    session.user.isSuperAdmin ||
    hasPermission(roleId, "rework:manage") ||
    hasPermission(roleId, "rework:update_assigned") ||
    hasPermission(roleId, "rework:recommend") ||
    hasPermission(roleId, "qc:read_all") ||
    hasPermission(roleId, "qc:read_assigned") ||
    hasPermission(roleId, "reports:read_all") ||
    hasPermission(roleId, "reports:view_all");
  if (!canReadRework) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to view rework order." }, { status: 403 });
  }

  // Someone who only does repairs sees the repairs given to them, and no others.
  const ownOnly = !session.user.isSuperAdmin && !["rework:manage", "rework:recommend", "qc:read_all", "qc:read_assigned", "reports:read_all", "reports:view_all"].some((p) => hasPermission(roleId, p));

  try {
    const data = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Fetch Rework Order
        const orderRes = await client.query(
          `
          SELECT ro.*,
                 po.order_number, po.status AS order_status,
                 poi.batch_number, poi.ordered_quantity,
                 p.name AS product_name, p.sku AS product_sku, p.tolerance_mm,
                 fd.name AS department_name, fd.code AS department_code,
                 (SELECT f.name FROM qc_inspections q JOIN factory_floors f ON f.id=q.floor_id AND f.tenant_id=q.tenant_id WHERE q.id=ro.original_inspection_id AND q.tenant_id=ro.tenant_id) AS floor_name,
                 u.full_name AS assigned_to_name,
                 c_user.full_name AS completed_by_name,
                 qi.inspection_number AS original_inspection_number,
                 qi.inspector_id AS original_inspector_id,
                 orig_insp_user.full_name AS original_inspector_name,
                 ri.inspection_number AS reinspection_number,
                 ri.status AS reinspection_status, ri.inspector_id AS reinspection_inspector_id
          FROM rework_orders ro
          JOIN production_orders po ON po.id = ro.order_id AND po.tenant_id = ro.tenant_id
          JOIN production_order_items poi ON poi.id = ro.order_item_id AND poi.tenant_id = ro.tenant_id
          JOIN products p ON p.id = ro.product_id AND p.tenant_id = ro.tenant_id
          JOIN qc_inspections qi ON qi.id = ro.original_inspection_id AND qi.tenant_id = ro.tenant_id
          LEFT JOIN users orig_insp_user ON orig_insp_user.id = qi.inspector_id
          LEFT JOIN factory_departments fd ON fd.id = ro.department_id AND fd.tenant_id = ro.tenant_id
          LEFT JOIN users u ON u.id = ro.assigned_to_user_id
          LEFT JOIN users c_user ON c_user.id = ro.completed_by
          LEFT JOIN qc_inspections ri ON ri.id = ro.reinspection_id AND ri.tenant_id = ro.tenant_id
          WHERE ro.id = $1 AND ro.tenant_id = $2
          `,
          [id, session.user.tenantId]
        );

        if (orderRes.rows.length === 0 || (ownOnly && orderRes.rows[0].assigned_to_user_id !== session.user.userId)) {
          return null;
        }

        const reworkOrder = orderRes.rows[0];

        // 2. Fetch Defect Details & CAD Annotations if linked
        let defect = null;
        if (reworkOrder.defect_id) {
          const defectRes = await client.query(
            `SELECT * FROM qc_defects WHERE id = $1 AND tenant_id = $2`,
            [reworkOrder.defect_id, session.user.tenantId]
          );
          if (defectRes.rows.length > 0) {
            defect = defectRes.rows[0];
          }
        }

        // 3. Fetch Event Timeline History
        const eventsRes = await client.query(
          `
          SELECT re.*, u.full_name AS actor_name, u.email AS actor_email
          FROM rework_events re
          LEFT JOIN users u ON u.id = re.actor_id
          WHERE re.rework_order_id = $1 AND re.tenant_id = $2
          ORDER BY re.created_at ASC
          `,
          [id, session.user.tenantId]
        );

        // 4. Fetch Evidence (Both Before-Rework from original inspection/defect AND After-Rework photos)
        const evidenceRes = await client.query(
          `
          SELECT qe.id, qe.evidence_type, qe.file_name, qe.file_size_bytes,
                 qe.mime_type, qe.sha256_watermarked, qe.device_captured_at,
                 qe.server_received_at, qe.watermark_text_burned, qe.piece_number,
                 u.full_name AS captured_by_name
          FROM qc_evidence qe
          LEFT JOIN users u ON u.id = qe.created_by
          WHERE qe.tenant_id = $1 AND (
            qe.rework_order_id = $2 OR
            (qe.defect_id = $3 AND $3 IS NOT NULL) OR
            (qe.inspection_id = $4 AND qe.piece_number = $5 AND $5 IS NOT NULL)
          )
          ORDER BY qe.server_received_at ASC
          `,
          [
            session.user.tenantId,
            id,
            reworkOrder.defect_id,
            reworkOrder.original_inspection_id,
            reworkOrder.piece_number,
          ]
        );

        const beforeEvidence = evidenceRes.rows.filter(
          (e: any) => e.evidence_type === "defect_photo" || e.evidence_type === "rework_before" || e.evidence_type === "inspection_photo"
        );
        const afterEvidence = evidenceRes.rows.filter(
          (e: any) => e.evidence_type === "rework_after"
        );

        return {
          reworkOrder,
          defect,
          events: eventsRes.rows,
          evidence: {
            before: beforeEvidence,
            after: afterEvidence,
            all: evidenceRes.rows,
          },
        };
      }
    );

    if (!data) {
      return NextResponse.json({ error: "Rework order not found" }, { status: 404 });
    }

    return NextResponse.json(data);
  } catch (error: any) {
    console.error("GET /api/qc/rework/[id] error:", error);
    return NextResponse.json({ error: "Failed to fetch rework order" }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid rework order ID." }, { status: 400 });
  }
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const roleId = session.user.roleId;
  if (
    !roleId ||
    (!hasPermission(roleId, "rework:manage") &&
      !hasPermission(roleId, "rework:update_assigned"))
  ) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to update rework orders" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const validated = updateReworkSchema.parse(body);

    const updated = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // Fetch current rework order state
        const curRes = await client.query(
          `SELECT * FROM rework_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [id, session.user.tenantId]
        );
        if (curRes.rows.length === 0) {
          throw new ReworkRuleError("Rework order not found", 404);
        }
        const current = curRes.rows[0];
        if (validated.departmentId) {
          const deptCheck = await client.query(
            `SELECT 1 FROM factory_departments WHERE id = $1 AND tenant_id = $2`,
            [validated.departmentId, session.user.tenantId]
          );
          if (!deptCheck.rowCount) {
            throw new ReworkRuleError("Department not found in this company.", 400);
          }
        }
        if (validated.assignedToUserId) {
          if (!hasPermission(roleId,"rework:manage") || !(await client.query(
            `SELECT 1 FROM tenant_memberships m JOIN users u ON u.id=m.user_id
             WHERE m.tenant_id=$1 AND m.user_id=$2 AND m.status='active' AND u.status='active'
             AND m.role_id IN ('PRODUCTION_SUPERVISOR','PRODUCTION_STAFF','QA_MANAGER','COMPANY_ADMIN')`,
            [session.user.tenantId,validated.assignedToUserId]
          )).rowCount) throw new ReworkRuleError("Choose an active rework owner in this company.", 400);
        }
        if (!hasPermission(roleId,"rework:manage") && current.assigned_to_user_id !== session.user.userId) {
          throw new ReworkRuleError("Forbidden: this rework order is not assigned to you.", 403);
        }
        const prevStatus = current.rework_status;
        const newStatus = validated.status || prevStatus;

        // Role-based state transition verification
        if (validated.status && validated.status !== prevStatus) {
          if (newStatus==="assigned" && !(validated.assignedToUserId||current.assigned_to_user_id)) {
            throw new ReworkRuleError("Choose a rework owner before assigning.", 400);
          }
          const transitions:Record<string,string[]> = {
            open:["assigned","in_progress"], assigned:["in_progress"], in_progress:["completed"],
            completed:["awaiting_reinspection"], reinspection_failed:["in_progress"],
            reinspection_passed:["closed"],
          };
          if (!transitions[prevStatus]?.includes(newStatus)) {
            throw new ReworkRuleError(`Invalid rework transition from ${prevStatus} to ${newStatus}.`, 409);
          }
          // Whoever does the repair starts and finishes it. The rest is for managers.
          if (!hasPermission(roleId, "rework:manage")) {
            const allowed = ["in_progress", "completed"];
            if (!allowed.includes(newStatus)) {
              throw new ReworkRuleError(`You are not authorized to move a repair to '${newStatus}'.`, 403);
            }
          }
        }

        // Prepare updates
        const updates: string[] = [];
        const params: any[] = [id, session.user.tenantId];

        if (validated.status) {
          params.push(validated.status);
          updates.push(`rework_status = $${params.length}`);

          if (validated.status === "completed") {
            params.push(new Date().toISOString());
            updates.push(`completed_at = $${params.length}`);
            params.push(session.user.userId);
            updates.push(`completed_by = $${params.length}`);
          }
        }

        if (validated.departmentId !== undefined) {
          params.push(validated.departmentId);
          updates.push(`department_id = $${params.length}`);
        }

        if (validated.assignedToUserId !== undefined) {
          params.push(validated.assignedToUserId);
          updates.push(`assigned_to_user_id = $${params.length}`);
          if (validated.assignedToUserId) {
            params.push(new Date().toISOString());
            updates.push(`assigned_date = $${params.length}`);
            if (current.rework_status === "open" && !validated.status) {
              params.push("assigned");
              updates.push(`rework_status = $${params.length}`);
            }
          }
        }

        if (validated.targetCompletionDate !== undefined) {
          params.push(validated.targetCompletionDate);
          updates.push(`target_completion_date = $${params.length}`);
        }

        if (validated.reworkNotes !== undefined) {
          params.push(validated.reworkNotes);
          updates.push(`rework_notes = $${params.length}`);
        }

        params.push(new Date().toISOString());
        updates.push(`updated_at = $${params.length}`);

        const updateQuery = `
          UPDATE rework_orders
          SET ${updates.join(", ")}
          WHERE id = $1 AND tenant_id = $2
          RETURNING *
        `;

        const updateRes = await client.query(updateQuery, params);
        const updatedRow = updateRes.rows[0];

        // Insert immutable event into rework_events log
        const actionName = validated.status ? `transition_to_${validated.status}` : "update_details";
        await client.query(
          `
          INSERT INTO rework_events (
            tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
          `,
          [
            session.user.tenantId,
            id,
            prevStatus,
            updatedRow.rework_status,
            session.user.userId,
            actionName,
            validated.actionNotes || validated.reworkNotes || `Rework updated from ${prevStatus} to ${updatedRow.rework_status}`,
          ]
        );

        if (validated.assignedToUserId && validated.assignedToUserId !== current.assigned_to_user_id)
          await tell(client, session.user.tenantId!, session.user.userId, { users: [validated.assignedToUserId] }, `You have been asked to repair ${updatedRow.rework_number}: ${updatedRow.defect_description}`.slice(0, 300), { type: "rework", id }, `assigned:${updatedRow.updated_at.toISOString()}`);
        if (validated.status === "completed") await tell(client, session.user.tenantId!, session.user.userId,
          { roles: ["QA_MANAGER"], users: [(await client.query("SELECT inspector_id FROM qc_inspections WHERE tenant_id=$1 AND id=$2", [session.user.tenantId, current.original_inspection_id])).rows[0]?.inspector_id] },
          `${updatedRow.rework_number} is repaired and ready to reinspect.`, { type: "rework", id }, `completed:${updatedRow.updated_at.toISOString()}`);
        return updatedRow;
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "REWORK_ORDER_UPDATED",
      entityType: "rework_order",
      entityId: id,
      changes: {
        status: updated.rework_status,
        departmentId: updated.department_id,
        assignedTo: updated.assigned_to_user_id,
      },
    });

    return NextResponse.json({ reworkOrder: updated });
  } catch (error: any) {
    if (error instanceof ReworkRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    console.error("PATCH /api/qc/rework/[id] error:", error);
    return NextResponse.json({ error: "Failed to update rework order" }, { status: 500 });
  }
}
