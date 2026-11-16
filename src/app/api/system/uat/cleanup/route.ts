import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { adminPool, withTenantContext } from "@/db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Unauthorized: Missing active tenant context" }, { status: 401 });
  }

  const authorizedRoles = ["QA_MANAGER", "COMPANY_ADMIN", "PLATFORM_SUPER_ADMIN"];
  if (!authorizedRoles.includes(session.user.roleId) && !session.user.isSuperAdmin) {
    return NextResponse.json(
      { error: "Forbidden: Only QA Managers and Administrators can perform UAT resets." },
      { status: 403 }
    );
  }

  const client = await adminPool.connect();

  try {
    // 1. Strictly verify the active company is an isolated UAT tenant
    const compRes = await client.query(
      `SELECT id, code, name, settings FROM companies WHERE id = $1`,
      [session.user.tenantId]
    );

    if (compRes.rowCount === 0) {
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    const company = compRes.rows[0];
    const isUatTenant =
      company.code === "NOBLE_UAT" ||
      (company.settings && company.settings.is_uat === true);

    if (!isUatTenant) {
      return NextResponse.json(
        {
          error: "Forbidden: UAT cleanup can only be executed on UAT Simulation Lab tenants. Commercial production data is strictly protected.",
        },
        { status: 403 }
      );
    }

    // 2. Execute safe reset inside tenant transaction
    const tenantId = session.user.tenantId;
    const userId = session.user.userId;

    await withTenantContext({ tenantId, userId }, async (tClient) => {
      // Clean up child tables first
      await tClient.query(`DELETE FROM qc_dispatch_shipments WHERE tenant_id = $1;`, [tenantId]);
      await tClient.query(`DELETE FROM qc_dispatch_clearances WHERE tenant_id = $1;`, [tenantId]);
      await tClient.query(`DELETE FROM rework_orders WHERE tenant_id = $1;`, [tenantId]);
      await tClient.query(`DELETE FROM qc_rejections WHERE tenant_id = $1;`, [tenantId]);
      await tClient.query(`DELETE FROM qc_defects WHERE tenant_id = $1;`, [tenantId]);
      await tClient.query(`DELETE FROM qc_inspections WHERE tenant_id = $1;`, [tenantId]);

      // Re-seed clean baseline UAT records
      const ordRes = await tClient.query(`
        SELECT o.id AS order_id, oi.id AS item_id, p.id AS product_id, d.id AS drawing_id, f.id AS floor_id
        FROM production_orders o
        JOIN production_order_items oi ON oi.order_id = o.id
        JOIN products p ON p.id = oi.product_id
        LEFT JOIN product_drawings d ON d.product_id = p.id AND d.is_current = true
        LEFT JOIN factory_floors f ON f.tenant_id = o.tenant_id
        WHERE o.tenant_id = $1 AND o.order_number = 'UAT-PO-2026-901'
        LIMIT 1;
      `, [tenantId]);

      if (ordRes.rowCount && ordRes.rowCount > 0) {
        const { order_id, item_id, product_id, drawing_id, floor_id } = ordRes.rows[0];

        // 1. Raw Material QC (Approved baseline)
        await tClient.query(`
          INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
            inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
            rework_quantity, rejected_quantity, notes, created_at, updated_at
          ) VALUES (
            $1, 'raw_material', $2, $3, $4, $5, $6,
            $7, 'UAT-QC-RAW-001', 'approved', 50, 48,
            0, 2, 'UAT Raw timber moisture content: 10.2% (Target: 8-12%). Clean baseline.',
            NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days'
          );
        `, [tenantId, order_id, item_id, product_id, drawing_id, floor_id, userId]);

        // 2. Component QC (Pending Review for senior testing)
        const cmpRes = await tClient.query(`
          INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
            inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
            rework_quantity, rejected_quantity, notes, created_at, updated_at
          ) VALUES (
            $1, 'component', $2, $3, $4, $5, $6,
            $7, 'UAT-QC-CMP-001', 'under_review', 50, 47,
            2, 1, 'UAT Component joinery verification: Tenons pass. 2 leg mortises require shimming.',
            NOW() - INTERVAL '1 day', NOW()
          )
          RETURNING id;
        `, [tenantId, order_id, item_id, product_id, drawing_id, floor_id, userId]);
        const cmpId = cmpRes.rows[0].id;

        // Defect with CAD coordinate pinpointing
        const defRes = await tClient.query(`
          INSERT INTO qc_defects (
            tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
            description, action_recommended, cad_x, cad_y
          ) VALUES (
            $1, $2, 3, 'DEF-UAT-MRT-01', 'dimensional', 'major',
            'Mortise pocket depth variance (52.4mm vs 50.0mm nominal at CAD x: 185.5, y: 92.25)',
            'rework', 185.50, 92.25
          )
          RETURNING id;
        `, [tenantId, cmpId]);
        const defId = defRes.rows[0].id;

        // Rework Order
        await tClient.query(`
          INSERT INTO rework_orders (
            tenant_id, rework_number, original_inspection_id, defect_id, order_id, order_item_id, product_id,
            piece_number, defect_category, defect_description, affected_quantity, severity,
            assigned_to_user_id, assigned_date, target_completion_date, rework_status, rework_notes
          ) VALUES (
            $1, 'UAT-RWK-001', $2, $3, $4, $5, $6,
            3, 'dimensional', 'Mortise pocket depth variance on leg joint', 2, 'major',
            $7, NOW() - INTERVAL '1 day', CURRENT_DATE + INTERVAL '2 days', 'in_progress',
            'Shim mortise pocket with kiln-dried teak veneer and re-mill to exactly 50.0mm'
          );
        `, [tenantId, cmpId, defId, order_id, item_id, product_id, userId]);

        // Rejection
        await tClient.query(`
          INSERT INTO qc_rejections (
            tenant_id, inspection_id, order_id, order_item_id, product_id, rejection_number, quantity, reason, severity,
            disposition_status, disposition_notes, created_at
          ) VALUES (
            $1, $2, $3, $4, $5, 'UAT-REJ-001', 1, 'Deep internal sapwood knot failed ultrasonic structural density', 'critical',
            'pending_disposition', 'Awaiting Senior QA Manager scrap authorization',
            NOW() - INTERVAL '1 day'
          );
        `, [tenantId, cmpId, order_id, item_id, product_id]);

        // Approved Final QC & Dispatch Clearance
        const finRes = await tClient.query(`
          INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
            inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
            rework_quantity, rejected_quantity, notes, created_at, updated_at
          ) VALUES (
            $1, 'final', $2, $3, $4, $5, $6,
            $7, 'UAT-QC-FIN-001', 'approved', 25, 25,
            0, 0, 'UAT Batch 1 Packaging & Hardware audit approved for test clearance',
            NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day'
          )
          RETURNING id;
        `, [tenantId, order_id, item_id, product_id, drawing_id, floor_id, userId]);
        const finId = finRes.rows[0].id;

        const clrRes = await tClient.query(`
          INSERT INTO qc_dispatch_clearances (
            tenant_id, order_id, order_item_id, product_id, inspection_id, clearance_number,
            cleared_quantity, dispatched_quantity, approved_by, status, notes
          ) VALUES (
            $1, $2, $3, $4, $5, 'UAT-DSP-001',
            25, 10, $6, 'partially_dispatched', 'UAT Dispatch Clearance for 25 units'
          )
          RETURNING id;
        `, [tenantId, order_id, item_id, product_id, finId, userId]);
        const clrId = clrRes.rows[0].id;

        await tClient.query(`
          INSERT INTO qc_dispatch_shipments (
            tenant_id, clearance_id, shipment_number, quantity_shipped,
            carrier_name, waybill_or_tracking, dispatched_by
          ) VALUES (
            $1, $2, 'UAT-SHP-001', 10,
            'Simulated Global Freight Carrier', 'UAT-TRK-99001', $3
          );
        `, [tenantId, clrId, userId]);
      }

      // Log to immutable audit trail
      await tClient.query(`
        INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, changes)
        VALUES ($1, $2, 'UAT_ENVIRONMENT_RESET', 'tenant', $3, '{"resetBy": "QA_MANAGER", "status": "clean_baseline_restored"}'::jsonb);
      `, [tenantId, userId, String(tenantId)]);
    });

    return NextResponse.json({
      success: true,
      message: "UAT Simulation Environment successfully reset to clean baseline.",
      tenant: company.name,
      resetAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : "Internal server error during UAT cleanup";
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  } finally {
    client.release();
  }
}
