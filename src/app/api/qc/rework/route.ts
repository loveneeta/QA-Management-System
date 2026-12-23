import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";

const createReworkSchema = z.object({
  originalInspectionId: z.string().uuid(),
  defectId: z.string().uuid().optional(),
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  productId: z.string().uuid(),
  pieceNumber: z.number().int().optional(),
  defectCategory: z.string().min(1),
  defectDescription: z.string().min(1),
  defectLocation: z.string().optional(),
  affectedQuantity: z.number().int().min(1).default(1),
  severity: z.enum(["minor", "major", "critical"]).default("major"),
  departmentId: z.string().uuid().optional(),
  assignedToUserId: z.string().uuid().optional(),
  targetCompletionDate: z.string().optional(),
  reworkNotes: z.string().optional(),
});

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const orderId = searchParams.get("orderId");
  const departmentId = searchParams.get("departmentId");

  try {
    const reworkOrders = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT ro.id, ro.rework_number, ro.original_inspection_id, ro.defect_id,
                 ro.order_id, ro.order_item_id, ro.product_id, ro.piece_number,
                 ro.defect_category, ro.defect_description, ro.defect_location,
                 ro.affected_quantity, ro.severity, ro.department_id,
                 ro.assigned_to_user_id, ro.assigned_date, ro.target_completion_date,
                 ro.rework_status, ro.rework_notes, ro.reinspection_id,
                 ro.completed_at, ro.completed_by, ro.created_at, ro.updated_at,
                 po.order_number,
                 p.name AS product_name, p.sku AS product_sku,
                 fd.name AS department_name, fd.code AS department_code,
                 u.full_name AS assigned_to_name,
                 c_user.full_name AS completed_by_name,
                 qi.inspection_number AS original_inspection_number,
                 ri.inspection_number AS reinspection_number,
                 ri.status AS reinspection_status
          FROM rework_orders ro
          JOIN production_orders po ON po.id = ro.order_id AND po.tenant_id = ro.tenant_id
          JOIN products p ON p.id = ro.product_id AND p.tenant_id = ro.tenant_id
          JOIN qc_inspections qi ON qi.id = ro.original_inspection_id AND qi.tenant_id = ro.tenant_id
          LEFT JOIN factory_departments fd ON fd.id = ro.department_id AND fd.tenant_id = ro.tenant_id
          LEFT JOIN users u ON u.id = ro.assigned_to_user_id
          LEFT JOIN users c_user ON c_user.id = ro.completed_by
          LEFT JOIN qc_inspections ri ON ri.id = ro.reinspection_id AND ri.tenant_id = ro.tenant_id
          WHERE ro.tenant_id = $1
        `;
        const params: any[] = [session.user.tenantId];

        if (status && status !== "all") {
          params.push(status);
          query += ` AND ro.rework_status = $${params.length}`;
        }
        if (orderId) {
          params.push(orderId);
          query += ` AND ro.order_id = $${params.length}`;
        }
        if (departmentId) {
          params.push(departmentId);
          query += ` AND ro.department_id = $${params.length}`;
        }

        query += ` ORDER BY ro.created_at DESC`;

        const res = await client.query(query, params);
        return res.rows;
      }
    );

    return NextResponse.json({ reworkOrders });
  } catch (error: any) {
    console.error("GET /api/qc/rework error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch rework orders" }, { status: 500 });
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

  const roleId = session.user.roleId;
  if (
    !roleId ||
    (!hasPermission(roleId, "rework:manage") &&
      !hasPermission(roleId, "rework:recommend"))
  ) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to create rework orders" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const validated = createReworkSchema.parse(body);

    const result = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // Generate tenant-scoped sequential rework number (RW-YYYY-XXXX)
        const year = new Date().getFullYear();
        await lockNumberSequence(client, session.user.tenantId!, "rework");
        const countRes = await client.query(
          `SELECT COALESCE(MAX(substring(rework_number from '([0-9]+)$')::bigint),0)::text as count FROM rework_orders WHERE tenant_id = $1 AND rework_number LIKE $2`,
          [session.user.tenantId, `RW-${year}-%`]
        );
        const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
        const reworkNumber = `RW-${year}-${seq}`;

        const initialStatus = validated.assignedToUserId ? "assigned" : "open";
        const assignedDate = validated.assignedToUserId ? new Date().toISOString() : null;

        const insertRes = await client.query(
          `
          INSERT INTO rework_orders (
            tenant_id, rework_number, original_inspection_id, defect_id,
            order_id, order_item_id, product_id, piece_number,
            defect_category, defect_description, defect_location,
            affected_quantity, severity, department_id,
            assigned_to_user_id, assigned_date, target_completion_date,
            rework_status, rework_notes
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7, $8,
            $9, $10, $11,
            $12, $13, $14,
            $15, $16, $17,
            $18, $19
          ) RETURNING *
          `,
          [
            session.user.tenantId,
            reworkNumber,
            validated.originalInspectionId,
            validated.defectId || null,
            validated.orderId,
            validated.orderItemId,
            validated.productId,
            validated.pieceNumber || null,
            validated.defectCategory,
            validated.defectDescription,
            validated.defectLocation || null,
            validated.affectedQuantity,
            validated.severity,
            validated.departmentId || null,
            validated.assignedToUserId || null,
            assignedDate,
            validated.targetCompletionDate || null,
            initialStatus,
            validated.reworkNotes || null,
          ]
        );

        const newRework = insertRes.rows[0];

        // Record initial event in immutable rework_events log
        await client.query(
          `
          INSERT INTO rework_events (
            tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
          ) VALUES ($1, $2, NULL, $3, $4, 'created', $5)
          `,
          [
            session.user.tenantId,
            newRework.id,
            initialStatus,
            session.user.userId,
            `Rework order ${reworkNumber} created for ${validated.defectCategory} defect`,
          ]
        );

        return newRework;
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "REWORK_ORDER_CREATED",
      entityType: "rework_order",
      entityId: result.id,
      changes: {
        reworkNumber: result.rework_number,
        defectCategory: result.defect_category,
        affectedQuantity: result.affected_quantity,
        status: result.rework_status,
      },
    });

    return NextResponse.json({ reworkOrder: result }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/qc/rework error:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    return NextResponse.json({ error: error.message || "Failed to create rework order" }, { status: 500 });
  }
}
