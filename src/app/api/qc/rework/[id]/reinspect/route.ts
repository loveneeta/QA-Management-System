import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const reinspectSchema = z.object({
  notes: z.string().optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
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
    (!hasPermission(roleId, "qc:create") &&
      !hasPermission(roleId, "qc:create_assigned"))
  ) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to initiate reinspection" }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const validated = reinspectSchema.parse(body);

    const result = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // 1. Get rework order
        const roRes = await client.query(
          `
          SELECT ro.*, qi.stage, qi.drawing_id, qi.floor_id
          FROM rework_orders ro
          JOIN qc_inspections qi ON qi.id = ro.original_inspection_id AND qi.tenant_id = ro.tenant_id
          WHERE ro.id = $1 AND ro.tenant_id = $2
          `,
          [id, session.user.tenantId]
        );

        if (roRes.rows.length === 0) {
          throw new Error("Rework order not found");
        }

        const ro = roRes.rows[0];

        // 2. Generate new linked reinspection number
        const year = new Date().getFullYear();
        const countRes = await client.query(
          `SELECT COUNT(*)::int as count FROM qc_inspections WHERE tenant_id = $1`,
          [session.user.tenantId]
        );
        const seq = (countRes.rows[0].count + 1).toString().padStart(4, "0");
        const reinspectionNumber = `INSP-${year}-${seq}-RE`;

        // 3. Create linked reinspection
        const inspRes = await client.query(
          `
          INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id,
            drawing_id, inspector_id, floor_id, department_id,
            inspection_number, status, inspected_quantity,
            accepted_quantity, rework_quantity, rejected_quantity,
            parent_inspection_id, rework_order_id, is_reinspection,
            notes
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, 'in_progress', $11,
            0, 0, 0,
            $12, $13, TRUE,
            $14
          ) RETURNING *
          `,
          [
            session.user.tenantId,
            ro.stage || "inline",
            ro.order_id,
            ro.order_item_id,
            ro.product_id,
            ro.drawing_id || null,
            session.user.userId,
            ro.floor_id || null,
            ro.department_id || null,
            reinspectionNumber,
            ro.affected_quantity || 1,
            ro.original_inspection_id,
            ro.id,
            validated.notes || `Reinspection for Rework Order ${ro.rework_number}`,
          ]
        );

        const newInspection = inspRes.rows[0];

        // 4. Update rework order status and link reinspection
        await client.query(
          `
          UPDATE rework_orders
          SET rework_status = 'awaiting_reinspection',
              reinspection_id = $1,
              updated_at = NOW()
          WHERE id = $2 AND tenant_id = $3
          `,
          [newInspection.id, ro.id, session.user.tenantId]
        );

        // 5. Append event to rework_events log
        await client.query(
          `
          INSERT INTO rework_events (
            tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
          ) VALUES ($1, $2, $3, 'awaiting_reinspection', $4, 'reinspection_initiated', $5)
          `,
          [
            session.user.tenantId,
            ro.id,
            ro.rework_status,
            session.user.userId,
            `Linked reinspection ${reinspectionNumber} created by inspector`,
          ]
        );

        return {
          reinspection: newInspection,
          reworkOrderId: ro.id,
        };
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "REINSPECTION_INITIATED",
      entityType: "qc_inspection",
      entityId: result.reinspection.id,
      changes: {
        reworkOrderId: result.reworkOrderId,
        reinspectionNumber: result.reinspection.inspection_number,
      },
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/qc/rework/[id]/reinspect error:", error);
    return NextResponse.json({ error: error.message || "Failed to initiate reinspection" }, { status: 500 });
  }
}
