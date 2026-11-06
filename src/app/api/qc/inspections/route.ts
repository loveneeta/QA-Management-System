import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const createInspectionSchema = z.object({
  orderId: z.string().uuid(),
  orderItemId: z.string().uuid(),
  floorId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  notes: z.string().optional(),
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
  const stage = searchParams.get("stage") || "inline";
  const status = searchParams.get("status");

  const inspections = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT qi.id, qi.stage, qi.inspection_number, qi.status,
               qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
               qi.submitted_at, qi.approved_at, qi.created_at,
               po.id AS order_id, po.order_number,
               poi.id AS order_item_id, poi.batch_number, poi.ordered_quantity,
               p.id AS product_id, p.name AS product_name, p.sku, p.tolerance_mm,
               pd.drawing_number, pd.version AS drawing_version,
               u.full_name AS inspector_name,
               approver.full_name AS approved_by_name,
               ff.name AS floor_name, ff.code AS floor_code,
               COUNT(DISTINCT qd.id)::int AS defect_count
        FROM qc_inspections qi
        JOIN production_orders po ON po.id = qi.order_id AND po.tenant_id = qi.tenant_id
        JOIN production_order_items poi ON poi.id = qi.order_item_id AND poi.tenant_id = qi.tenant_id
        JOIN products p ON p.id = qi.product_id AND p.tenant_id = qi.tenant_id
        LEFT JOIN product_drawings pd ON pd.id = qi.drawing_id AND pd.tenant_id = qi.tenant_id
        LEFT JOIN users u ON u.id = qi.inspector_id
        LEFT JOIN users approver ON approver.id = qi.approved_by
        LEFT JOIN factory_floors ff ON ff.id = qi.floor_id AND ff.tenant_id = qi.tenant_id
        LEFT JOIN qc_defects qd ON qd.inspection_id = qi.id AND qd.tenant_id = qi.tenant_id
        WHERE qi.tenant_id = $1 AND qi.stage = $2
      `;
      const params: unknown[] = [session.user.tenantId, stage];

      if (status) {
        query += ` AND qi.status = $3`;
        params.push(status);
      }

      query += `
        GROUP BY qi.id, qi.stage, qi.inspection_number, qi.status,
                 qi.inspected_quantity, qi.accepted_quantity, qi.rework_quantity, qi.rejected_quantity,
                 qi.submitted_at, qi.approved_at, qi.created_at,
                 po.id, po.order_number, poi.id, poi.batch_number, poi.ordered_quantity,
                 p.id, p.name, p.sku, p.tolerance_mm,
                 pd.drawing_number, pd.version, u.full_name, approver.full_name, ff.name, ff.code
        ORDER BY qi.created_at DESC
      `;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, inspections });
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

  // Permission check
  const allowed =
    hasPermission(session.user.roleId, "qc:create") ||
    hasPermission(session.user.roleId, "qc:create_assigned") ||
    session.user.isSuperAdmin;

  if (!allowed) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to create inspection." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createInspectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { orderId, orderItemId, floorId, departmentId, notes } = parsed.data;

  const inspection = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify order & order item belong to tenant
      const itemRes = await client.query(
        `SELECT poi.id, poi.product_id, poi.batch_number, po.order_number,
                p.sku, p.name AS product_name, p.tolerance_mm, p.category_id,
                p.length_mm, p.width_mm, p.height_mm
         FROM production_order_items poi
         JOIN production_orders po ON po.id = poi.order_id AND po.tenant_id = poi.tenant_id
         JOIN products p ON p.id = poi.product_id AND p.tenant_id = poi.tenant_id
         WHERE poi.id = $1 AND poi.order_id = $2 AND poi.tenant_id = $3`,
        [orderItemId, orderId, session.user.tenantId]
      );

      if (itemRes.rows.length === 0) {
        throw new Error("Specified order item does not belong to this company.");
      }
      const itemData = itemRes.rows[0];

      // 2. Fetch current CAD drawing snapshot for this product
      const dwgRes = await client.query(
        `SELECT id, version, drawing_number FROM product_drawings
         WHERE product_id = $1 AND tenant_id = $2 AND is_current = true
         ORDER BY created_at DESC LIMIT 1`,
        [itemData.product_id, session.user.tenantId]
      );
      const drawingId = dwgRes.rows[0]?.id || null;

      // 3. Generate unique inspection number
      const countRes = await client.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections WHERE tenant_id = $1`,
        [session.user.tenantId]
      );
      const seq = (countRes.rows[0].count + 1).toString().padStart(4, "0");
      const inspectionNumber = `QC-INL-${new Date().getFullYear()}-${seq}`;

      // 4. Create inspection header with First-5 rule (inspected_quantity = 5)
      const inspRes = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
           inspector_id, floor_id, department_id, inspection_number, status,
           inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, notes
         ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, $7, $8, $9, 'in_progress', 5, 0, 0, 0, $10)
         RETURNING id, inspection_number, stage, status, inspected_quantity, created_at`,
        [
          session.user.tenantId,
          orderId,
          orderItemId,
          itemData.product_id,
          drawingId,
          session.user.userId,
          floorId || null,
          departmentId || null,
          inspectionNumber,
          notes || `First-5 Inline QC protocol for ${itemData.sku} (${itemData.order_number})`,
        ]
      );
      const createdInsp = inspRes.rows[0];

      // 5. Fetch template checklist items or use default standard items
      const chkRes = await client.query(
        `SELECT items FROM qc_checklists
         WHERE tenant_id = $1 AND stage = 'inline' AND (category_id = $2 OR category_id IS NULL)
         ORDER BY category_id NULLS LAST LIMIT 1`,
        [session.user.tenantId, itemData.category_id]
      );

      interface TemplateChecklistItem {
        id: string;
        name: string;
        type: string;
        unit?: string;
        nominalMm?: number;
        toleranceMm?: number;
      }

      const defaultTemplateItems: TemplateChecklistItem[] = [
        {
          id: "dim-len",
          name: "Overall Length Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: itemData.length_mm || 2000,
          toleranceMm: Number(itemData.tolerance_mm) || 2.0,
        },
        {
          id: "dim-wid",
          name: "Overall Width Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: itemData.width_mm || 1000,
          toleranceMm: Number(itemData.tolerance_mm) || 2.0,
        },
        {
          id: "dim-hgt",
          name: "Overall Height Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: itemData.height_mm || 760,
          toleranceMm: Number(itemData.tolerance_mm) || 2.0,
        },
        {
          id: "chk-joint",
          name: "Mortise & Tenon Joint Fit & Flushness",
          type: "checklist",
        },
        {
          id: "chk-surf",
          name: "Surface Roughness & Pre-Finish Sanding (P240+)",
          type: "checklist",
        },
        {
          id: "chk-moist",
          name: "Timber Moisture Content (< 12%)",
          type: "measurement",
          unit: "%",
          nominalMm: 10.0,
          toleranceMm: 2.0,
        },
      ];

      const templateItems: TemplateChecklistItem[] = chkRes.rows[0]?.items?.length > 0
        ? chkRes.rows[0].items
        : defaultTemplateItems;

      // 6. Pre-populate items for all 5 pieces
      for (let piece = 1; piece <= 5; piece++) {
        for (const item of templateItems) {
          await client.query(
            `INSERT INTO qc_inspection_items (
               tenant_id, inspection_id, piece_number, item_name, item_type,
               result, measured_value, nominal_value, tolerance_mm, unit
             ) VALUES ($1, $2, $3, $4, $5, 'pass', $6, $7, $8, $9)`,
            [
              session.user.tenantId,
              createdInsp.id,
              piece,
              item.name,
              item.type,
              item.nominalMm || null,
              item.nominalMm || null,
              item.toleranceMm || null,
              item.unit || "mm",
            ]
          );
        }
      }

      return createdInsp;
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "INSPECTION_CREATED",
    entityType: "qc_inspection",
    entityId: inspection.id,
    changes: {
      inspectionNumber: inspection.inspection_number,
      stage: "inline",
      rule: "first_5_pieces",
      inspectedQuantity: 5,
    },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, inspection }, { status: 201 });
}
