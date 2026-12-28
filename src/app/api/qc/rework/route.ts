import { LIST_LIMIT, newest, readPage } from "@/lib/paging";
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

const uuidSchema = z.string().uuid();

class ReworkInputError extends Error {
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
    return NextResponse.json({ error: "Forbidden: insufficient permissions to view rework orders." }, { status: 403 });
  }

  // Someone who only does repairs sees the repairs given to them, and no others.
  const ownOnly = !session.user.isSuperAdmin && !["rework:manage", "rework:recommend", "qc:read_all", "qc:read_assigned", "reports:read_all", "reports:view_all"].some((p) => hasPermission(roleId, p));

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const orderId = searchParams.get("orderId");
  const departmentId = searchParams.get("departmentId");
  if (orderId && !uuidSchema.safeParse(orderId).success) {
    return NextResponse.json({ error: "Invalid orderId parameter." }, { status: 400 });
  }
  if (departmentId && !uuidSchema.safeParse(departmentId).success) {
    return NextResponse.json({ error: "Invalid departmentId parameter." }, { status: 400 });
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
                 (SELECT f.name FROM qc_inspections q JOIN factory_floors f ON f.id=q.floor_id AND f.tenant_id=q.tenant_id WHERE q.id=ro.original_inspection_id AND q.tenant_id=ro.tenant_id) AS floor_name,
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

        if (ownOnly) { params.push(session.user.userId); query += ` AND ro.assigned_to_user_id = $${params.length}`; }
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

        const { q, like } = readPage(searchParams);
        if (q) {
          params.push(like);
          query += ` AND concat_ws(' ', ro.rework_number, po.order_number, p.sku, p.name, ro.defect_category, u.full_name) ILIKE $${params.length} ESCAPE '\\'`;
        }
        query += ` ORDER BY ro.created_at DESC LIMIT ${LIST_LIMIT + 1}`;

        const res = await client.query(query, params);
        return res.rows;
      }
    ));

    return NextResponse.json({ reworkOrders: page.rows, hasMore: page.hasMore });
  } catch (error: any) {
    console.error("GET /api/qc/rework error:", error);
    return NextResponse.json({ error: "Failed to fetch rework orders" }, { status: 500 });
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
        const inspCheck = await client.query(
          `SELECT id,inspector_id FROM qc_inspections
           WHERE id = $1 AND tenant_id = $2 AND order_id = $3 AND order_item_id = $4 AND product_id = $5`,
          [validated.originalInspectionId, session.user.tenantId, validated.orderId, validated.orderItemId, validated.productId]
        );
        if (inspCheck.rowCount === 0) {
          throw new ReworkInputError("Inspection, order, order item, and product do not match in this company.", 404);
        }
        if (!hasPermission(roleId, "rework:manage") && inspCheck.rows[0].inspector_id !== session.user.userId) throw new ReworkInputError("You can ask for a repair only on your own inspections.", 403);
        if (validated.defectId) {
          const defCheck = await client.query(
            `SELECT id FROM qc_defects WHERE id = $1 AND tenant_id = $2 AND inspection_id = $3`,
            [validated.defectId, session.user.tenantId, validated.originalInspectionId]
          );
          if (defCheck.rowCount === 0) {
            throw new ReworkInputError("Defect does not belong to the specified inspection.", 400);
          }
        }
        if (validated.departmentId) {
          const deptCheck = await client.query(
            `SELECT id FROM factory_departments WHERE id = $1 AND tenant_id = $2`,
            [validated.departmentId, session.user.tenantId]
          );
          if (deptCheck.rowCount === 0) {
            throw new ReworkInputError("Department not found in this company.", 400);
          }
        }
        if (validated.assignedToUserId) {
          const memCheck = await client.query(
            `SELECT 1 FROM tenant_memberships m JOIN users u ON u.id = m.user_id
             WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND u.status = 'active'`,
            [session.user.tenantId, validated.assignedToUserId]
          );
          if (memCheck.rowCount === 0) {
            throw new ReworkInputError("Assigned user is not an active member of this company.", 400);
          }
        }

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
    if (error instanceof ReworkInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    console.error("POST /api/qc/rework error:", error);
    return NextResponse.json({ error: "Failed to create rework order" }, { status: 500 });
  }
}
