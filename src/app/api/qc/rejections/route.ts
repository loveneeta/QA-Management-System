import { tell } from "@/lib/notify";
import { LIST_LIMIT, newest, readPage } from "@/lib/paging";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { lockNumberSequence } from "@/lib/db/number-sequence";

const createRejectionSchema = z.object({
  inspectionId: z.string().uuid(),
  defectId: z.string().uuid().optional(),
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  productId: z.string().uuid(),
  quantity: z.literal(1).default(1),
  pieceNumber: z.number().int().positive(),
  reason: z.string().min(1),
  severity: z.enum(["minor", "major", "critical"]).default("critical"),
  dispositionNotes: z.string().optional(),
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
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "rejection:manage") && !hasPermission(session.user.roleId, "rejection:recommend") && !hasPermission(session.user.roleId, "qc:read_all") && !hasPermission(session.user.roleId, "qc:read_assigned") && !hasPermission(session.user.roleId, "reports:read_all") && !hasPermission(session.user.roleId, "reports:view_all")) {
    return NextResponse.json({ error: "Your role cannot view rejections." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");

  try {
    const page = newest(await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT qr.id, qr.rejection_number, qr.inspection_id, qr.defect_id,
                 qr.order_id, qr.order_item_id, qr.product_id,
                 qr.quantity, qr.piece_number, qr.reason, qr.severity,
                 qr.disposition_status, qr.disposition_notes,
                 qr.dispositioned_at, qr.created_at,
                 po.order_number,
                 p.name AS product_name, p.sku AS product_sku,
                 qi.inspection_number,
                 disp_user.full_name AS dispositioned_by_name
          FROM qc_rejections qr
          JOIN production_orders po ON po.id = qr.order_id AND po.tenant_id = qr.tenant_id
          JOIN products p ON p.id = qr.product_id AND p.tenant_id = qr.tenant_id
          JOIN qc_inspections qi ON qi.id = qr.inspection_id AND qi.tenant_id = qr.tenant_id
          LEFT JOIN users disp_user ON disp_user.id = qr.dispositioned_by
          WHERE qr.tenant_id = $1
        `;
        const params: any[] = [session.user.tenantId];

        if (status && status !== "all") {
          params.push(status);
          query += ` AND qr.disposition_status = $${params.length}`;
        }

        const { q, like } = readPage(searchParams);
        if (q) {
          params.push(like);
          query += ` AND concat_ws(' ', qr.rejection_number, po.order_number, p.sku, p.name, qr.reason) ILIKE $${params.length} ESCAPE '\\'`;
        }
        query += ` ORDER BY qr.created_at DESC LIMIT ${LIST_LIMIT + 1}`;

        const res = await client.query(query, params);
        return res.rows;
      }
    ));

    return NextResponse.json({ rejections: page.rows, hasMore: page.hasMore });
  } catch (error: any) {
    console.error("GET /api/qc/rejections error:", error);
    return NextResponse.json({ error: "Failed to fetch rejections" }, { status: 500 });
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
    (!hasPermission(roleId, "rejection:manage") &&
      !hasPermission(roleId, "rejection:recommend") &&
      !hasPermission(roleId, "qc:create") &&
      !hasPermission(roleId, "qc:create_assigned"))
  ) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to record rejections" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const validated = createRejectionSchema.parse(body);

    const result = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const inspection=await client.query(`SELECT inspected_quantity,inspector_id FROM qc_inspections
          WHERE tenant_id=$1 AND id=$2 AND order_id=$3 AND order_item_id=$4 AND product_id=$5`,
          [session.user.tenantId,validated.inspectionId,validated.orderId,validated.orderItemId,validated.productId]);
        if(!inspection.rowCount||validated.pieceNumber>inspection.rows[0].inspected_quantity)
          throw new Error("Select a piece belonging to this inspection.");
        if(!session.user.isSuperAdmin&&!hasPermission(roleId,"rejection:manage")&&inspection.rows[0].inspector_id!==session.user.userId)
          throw new Error("You can reject pieces only on your own inspections.");
        if(validated.defectId && !(await client.query(`SELECT 1 FROM qc_defects WHERE tenant_id=$1
          AND id=$2 AND inspection_id=$3 AND piece_number=$4`,
          [session.user.tenantId,validated.defectId,validated.inspectionId,validated.pieceNumber])).rowCount)
          throw new Error("Selected defect does not belong to this piece.");
        // Generate sequential rejection number (REJ-YYYY-XXXX)
        const year = new Date().getFullYear();
        await lockNumberSequence(client, session.user.tenantId!, "rejections");
        const countRes = await client.query(
          `SELECT COALESCE(MAX(substring(rejection_number from '([0-9]+)$')::bigint),0)::text as count FROM qc_rejections WHERE tenant_id = $1 AND rejection_number LIKE $2`,
          [session.user.tenantId, `REJ-${year}-%`]
        );
        const seq = (Number(countRes.rows[0].count) + 1).toString().padStart(4, "0");
        const rejectionNumber = `REJ-${year}-${seq}`;

        const insertRes = await client.query(
          `
          INSERT INTO qc_rejections (
            tenant_id, rejection_number, inspection_id, defect_id,
            order_id, order_item_id, product_id,
            quantity, piece_number, reason, severity, disposition_status, disposition_notes
          ) VALUES (
            $1, $2, $3, $4,
            $5, $6, $7,
            $8, $9, $10, $11, 'pending_disposition', $12
          ) RETURNING *
          `,
          [
            session.user.tenantId,
            rejectionNumber,
            validated.inspectionId,
            validated.defectId || null,
            validated.orderId,
            validated.orderItemId,
            validated.productId,
            validated.quantity,
            validated.pieceNumber,
            validated.reason,
            validated.severity,
            validated.dispositionNotes || null,
          ]
        );

        await tell(client, session.user.tenantId!, session.user.userId, { roles: ["QA_MANAGER"] }, `${rejectionNumber}: ${validated.quantity} ${validated.quantity === 1 ? "piece" : "pieces"} rejected. ${validated.reason}`.slice(0, 300), { type: "rejection", id: insertRes.rows[0].id }, "recorded");
        return insertRes.rows[0];
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "REJECTION_LOGGED",
      entityType: "qc_rejection",
      entityId: result.id,
      changes: {
        rejectionNumber: result.rejection_number,
        quantity: result.quantity,
        reason: result.reason,
        severity: result.severity,
      },
    });

    return NextResponse.json({ rejection: result }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/qc/rejections error:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to record rejection" }, { status: 500 });
  }
}
