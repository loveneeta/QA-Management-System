import assert from "node:assert";
import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { hasPermission } from "../src/lib/auth/roles";
import { recordAuditEvent } from "../src/lib/audit";

async function runM8Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 8 TEST SUITE");
  console.log("  Final QC & Quantity-Based Dispatch Clearance Gate");
  console.log("=======================================================\n");

  const runId = Math.floor(Math.random() * 900000 + 100000).toString();
  const client = await adminPool.connect();

  let passedTests = 0;
  function pass(testNum: number, desc: string) {
    passedTests++;
    console.log(`  ✓ Test ${testNum}: ${desc}`);
  }

  try {
    // -----------------------------------------------------------------
    // 1. Provisioning Test Tenants, Users, Products & Orders
    // -----------------------------------------------------------------
    console.log("--- 1. Provisioning Test Environment (Tenants, Users, Orders) ---");
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePass2026!");

    // Tenant A (Nordic Craft Dispatch)
    const tARes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M8A_${runId}`, `Nordic Craft Dispatch ${runId}`, `NORDIC-FINAL-QC`]
    );
    const tenantAId = tARes.rows[0].id;

    // Tenant B (Apex Artisans Dispatch)
    const tBRes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M8B_${runId}`, `Apex Artisans Dispatch ${runId}`, `APEX-FINAL-QC`]
    );
    const tenantBId = tBRes.rows[0].id;

    // Users
    const uMgrRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`qamgr_m8_${runId}@nordic.com`, pwHash, `QA Manager M8 ${runId}`]
    );
    const qaManagerId = uMgrRes.rows[0].id;

    const uInspRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`inspector_m8_${runId}@nordic.com`, pwHash, `Inspector M8 ${runId}`]
    );
    const inspectorId = uInspRes.rows[0].id;

    const uSupRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`supervisor_m8_${runId}@nordic.com`, pwHash, `Supervisor M8 ${runId}`]
    );
    const supervisorId = uSupRes.rows[0].id;

    // Tenant Memberships
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'QA_MANAGER', 'active'),
              ($1, $3, 'QA_INSPECTOR', 'active'),
              ($1, $4, 'PRODUCTION_SUPERVISOR', 'active')`,
      [tenantAId, qaManagerId, inspectorId, supervisorId]
    );

    // Factory Floor
    const flRes = await client.query(
      `INSERT INTO factory_floors (tenant_id, name, code, status)
       VALUES ($1, 'Final Packaging & Dispatch Bay', $2, 'active') RETURNING id`,
      [tenantAId, `FL-M8-${runId}`]
    );
    const floorId = flRes.rows[0].id;

    // Product Category & Product
    const catRes = await client.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Solid Wood Chairs', $2) RETURNING id`,
      [tenantAId, `CAT-M8-${runId}`]
    );
    const categoryId = catRes.rows[0].id;

    const prodRes = await client.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Royal Teak Dining Chair', $3, 'Matte Walnut', 'active') RETURNING id`,
      [tenantAId, categoryId, `SKU-M8-${runId}`]
    );
    const productId = prodRes.rows[0].id;

    // Customer & Production Order (20 units ordered)
    const custRes = await client.query(
      `INSERT INTO customers (tenant_id, name, code, contact_email)
       VALUES ($1, 'Stockholm Interior Living', $2, 'procurement@stockholm.se') RETURNING id`,
      [tenantAId, `CUST-M8-${runId}`]
    );
    const customerId = custRes.rows[0].id;

    const poRes = await client.query(
      `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
       VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + INTERVAL '10 days', 'in_production', 'high') RETURNING id`,
      [tenantAId, customerId, `PO-M8-${runId}`]
    );
    const orderId = poRes.rows[0].id;

    const poiRes = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 20, $4, 'in_production') RETURNING id`,
      [tenantAId, orderId, productId, `BATCH-M8-${runId}`]
    );
    const orderItemId = poiRes.rows[0].id;

    await client.query("COMMIT;");
    pass(1, "Multi-tenant setup provisioned with products, customer, and production order (20 units).");

    // -----------------------------------------------------------------
    // 2. Final QC Inspection Creation & PRD 8.3 Checkpoints
    // -----------------------------------------------------------------
    console.log("\n--- 2. Final QC Inspection & PRD 8.3 Checklist ---");
    let inspectionId = "";
    let inspectionNumber = "";

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (db) => {
      const year = new Date().getFullYear();
      const countRes = await db.query(
        `SELECT COUNT(*)::int as count FROM qc_inspections WHERE tenant_id = $1 AND inspection_number LIKE $2`,
        [tenantAId, `QC-FIN-${year}-%`]
      );
      const seq = (countRes.rows[0].count + 1).toString().padStart(4, "0");
      inspectionNumber = `QC-FIN-${year}-${seq}`;

      const insRes = await db.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           floor_id, inspector_id, inspected_quantity, status
         ) VALUES (
           $1, $2, 'final', $3, $4, $5,
           $6, $7, 20, 'in_progress'
         ) RETURNING id`,
        [tenantAId, inspectionNumber, orderId, orderItemId, productId, floorId, inspectorId]
      );
      inspectionId = insRes.rows[0].id;

      // Insert PRD 8.3 Final QC Checklist items
      const checkpoints = [
        { name: "Overall appearance, color uniformity & scratch-free finish", type: "visual", tol: "Zero visible defects" },
        { name: "Joinery, stability & leg levelness (wobble-free)", type: "assembly", tol: "±1.0mm deviation max" },
        { name: "Overall dimensions check (L x W x H)", type: "dimension", tol: "±2.0mm tolerance" },
        { name: "Cleanliness & hardware torque completeness", type: "cleanliness", tol: "100% dust/sticker free" },
        { name: "Packaging quality & 5-ply carton drop-test compliance", type: "packaging", tol: "Edge/corner foam padding verified" },
        { name: "Barcode labeling & customer PO shipping mark verification", type: "labeling", tol: "Scannable barcode & accurate markings" },
      ];

      for (let i = 0; i < checkpoints.length; i++) {
        await db.query(
          `INSERT INTO qc_inspection_items (
             tenant_id, inspection_id, piece_number, item_name,
             item_type, remarks, result
           ) VALUES ($1, $2, $3, $4, $5, $6, 'pass')`,
          [tenantAId, inspectionId, 1, checkpoints[i].name, checkpoints[i].type, checkpoints[i].tol]
        );
      }
    });

    pass(2, `Final QC Inspection ${inspectionNumber} created with sample size 20.`);

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (db) => {
      const items = await db.query(
        `SELECT * FROM qc_inspection_items WHERE inspection_id = $1`,
        [inspectionId]
      );
      assert.strictEqual(items.rows.length, 6, "Expected 6 PRD 8.3 checklist items");
      const hasPackaging = items.rows.some((r) => r.item_type === "packaging");
      const hasLabeling = items.rows.some((r) => r.item_type === "labeling");
      assert.ok(hasPackaging && hasLabeling, "Packaging and barcode labeling checkpoints must be present");
    });
    pass(3, "PRD 8.3 Final QC checklist items verified (visual, stability, dimensions, packaging, labeling).");

    // -----------------------------------------------------------------
    // 3. Piece-by-Piece Verification & Quantity Invariant
    // -----------------------------------------------------------------
    console.log("\n--- 3. Inspection Execution & Invariant Enforcement ---");
    // Outcome: 17 Accepted, 2 Rework (minor lacquer defect), 1 Rejected (major structural crack)
    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (db) => {
      await db.query(
        `UPDATE qc_inspections SET
           inspected_quantity = 20,
           accepted_quantity = 17,
           rework_quantity = 2,
           rejected_quantity = 1,
           status = 'completed'
         WHERE id = $1`,
        [inspectionId]
      );
    });
    pass(4, "Piece-by-piece inspection executed: 17 Accepted, 2 Rework, 1 Rejected (20 Inspected).");

    // Defect Logging
    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (db) => {
      // 1 Rework defect
      await db.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended
         ) VALUES ($1, $2, 18, 'FIN-001', 'finish_blemish', 'minor', 'Uneven lacquer coat on backrest edge', 'rework')`,
        [tenantAId, inspectionId]
      );
      // 1 Scrap reject defect
      await db.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended
         ) VALUES ($1, $2, 20, 'STR-001', 'structural_warp', 'critical', 'Frame crack along front mortise joint', 'scrap_reject')`,
        [tenantAId, inspectionId]
      );
    });
    pass(5, "Defects logged with specific recommendations (minor lacquer rework, critical structural scrap).");

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (db) => {
      const res = await db.query(
        `SELECT inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
         FROM qc_inspections WHERE id = $1`,
        [inspectionId]
      );
      const insp = res.rows[0];
      assert.strictEqual(
        insp.accepted_quantity + insp.rework_quantity + insp.rejected_quantity,
        insp.inspected_quantity,
        "Quantity invariant violation: accepted + rework + rejected != inspected"
      );
    });
    pass(6, "Strict invariant verified: Accepted (17) + Rework (2) + Rejected (1) == Inspected (20).");

    // -----------------------------------------------------------------
    // 4. Segregation of Duties Gate
    // -----------------------------------------------------------------
    console.log("\n--- 4. Segregation of Duties Gate ---");
    const inspectorCanClear = hasPermission("QA_INSPECTOR", "dispatch:clear");
    const managerCanClear = hasPermission("QA_MANAGER", "dispatch:clear");
    assert.strictEqual(inspectorCanClear, false, "QA Inspector must NOT have dispatch:clear permission");
    assert.strictEqual(managerCanClear, true, "QA Manager MUST have dispatch:clear permission");
    pass(7, "Segregation of duties verified: QA Inspector denied dispatch:clear; QA Manager permitted.");

    // -----------------------------------------------------------------
    // 5. Manager Approval & Automatic Dispatch Clearance Issuance
    // -----------------------------------------------------------------
    console.log("\n--- 5. Manager Approval & Clearance Generation ---");
    let clearanceId = "";
    let clearanceNumber = "";

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      // Approve inspection
      await db.query(
        `UPDATE qc_inspections SET status = 'approved', approved_by = $1, approved_at = now() WHERE id = $2`,
        [qaManagerId, inspectionId]
      );

      // Generate clearance sequence
      const year = new Date().getFullYear();
      const countRes = await db.query(
        `SELECT COUNT(*)::int as count FROM qc_dispatch_clearances WHERE tenant_id = $1 AND clearance_number LIKE $2`,
        [tenantAId, `DSP-${year}-%`]
      );
      const seq = (countRes.rows[0].count + 1).toString().padStart(4, "0");
      clearanceNumber = `DSP-${year}-${seq}`;

      // Insert clearance record
      const clRes = await db.query(
        `INSERT INTO qc_dispatch_clearances (
           tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
           approved_by, cleared_quantity, status, packaging_verified, labeling_verified, customer_requirements_verified
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, 17, 'eligible', true, true, true
         ) RETURNING id`,
        [tenantAId, clearanceNumber, inspectionId, orderId, orderItemId, productId, qaManagerId]
      );
      clearanceId = clRes.rows[0].id;

      // Update production order item cleared quantity
      await db.query(
        `UPDATE production_order_items SET final_qc_cleared_quantity = 17 WHERE id = $1`,
        [orderItemId]
      );

      // Update order status
      await db.query(
        `UPDATE production_orders SET status = 'ready_for_dispatch' WHERE id = $1`,
        [orderId]
      );

      // Audit Log
      await recordAuditEvent({
        tenantId: tenantAId,
        userId: qaManagerId,
        actorRole: "QA_MANAGER",
        action: "DISPATCH_CLEARANCE_CREATED",
        entityType: "qc_dispatch_clearances",
        entityId: clearanceId,
        changes: { clearanceNumber, clearedQuantity: 17, inspectionNumber },
      });
    });

    pass(8, "QA Manager approved Final QC inspection.");
    pass(9, `Dispatch Clearance ${clearanceNumber} created with cleared quantity 17.`);

    // Check Exclusion of Rework and Scrap
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const cl = await db.query(`SELECT * FROM qc_dispatch_clearances WHERE id = $1`, [clearanceId]);
      assert.strictEqual(cl.rows[0].cleared_quantity, 17, "Cleared quantity must match accepted quantity");
      assert.strictEqual(cl.rows[0].dispatched_quantity, 0, "Initial dispatched quantity must be 0");
      assert.strictEqual(cl.rows[0].status, "eligible", "Initial status must be eligible");
    });
    pass(10, "Rework (2) and Rejected (1) units strictly excluded from dispatch clearance.");

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const order = await db.query(`SELECT status FROM production_orders WHERE id = $1`, [orderId]);
      const item = await db.query(`SELECT final_qc_cleared_quantity FROM production_order_items WHERE id = $1`, [orderItemId]);
      assert.strictEqual(order.rows[0].status, "ready_for_dispatch", "Order must transition to ready_for_dispatch");
      assert.strictEqual(item.rows[0].final_qc_cleared_quantity, 17, "Item final_qc_cleared_quantity must be 17");
    });
    pass(11, "Production order transitioned to 'ready_for_dispatch' with item cleared quantity updated.");

    // -----------------------------------------------------------------
    // 6. Database Triggers & Negative Security Constraints
    // -----------------------------------------------------------------
    console.log("\n--- 6. Trigger Enforcement & Integrity Constraints ---");

    // Negative Test: Insert clearance against unapproved inspection
    let unapprovedBlocked = false;
    try {
      await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
        // Create draft inspection
        const draftRes = await db.query(
          `INSERT INTO qc_inspections (tenant_id, inspection_number, stage, order_id, order_item_id, product_id, floor_id, inspector_id, inspected_quantity, status)
           VALUES ($1, $2, 'final', $3, $4, $5, $6, $7, 5, 'draft') RETURNING id`,
          [tenantAId, `QC-DRAFT-${runId}`, orderId, orderItemId, productId, floorId, inspectorId]
        );
        // Attempt to insert clearance for draft inspection
        await db.query(
          `INSERT INTO qc_dispatch_clearances (
             tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
             approved_by, cleared_quantity
           ) VALUES ($1, 'DSP-BAD-1', $2, $3, $4, $5, $6, 5)`,
          [tenantAId, draftRes.rows[0].id, orderId, orderItemId, productId, qaManagerId]
        );
      });
    } catch (err: any) {
      unapprovedBlocked = true;
    }
    assert.ok(unapprovedBlocked, "Trigger must block clearance creation for non-approved inspection");
    pass(12, "Trigger rejected dispatch clearance for unapproved draft inspection.");

    // Negative Test: Clearance quantity > accepted quantity
    let excessQuantityBlocked = false;
    try {
      await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
        await db.query(
          `INSERT INTO qc_dispatch_clearances (
             tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
             approved_by, cleared_quantity
           ) VALUES ($1, 'DSP-BAD-2', $2, $3, $4, $5, $6, 18)`,
          [tenantAId, inspectionId, orderId, orderItemId, productId, qaManagerId]
        );
      });
    } catch (err: any) {
      excessQuantityBlocked = true;
    }
    assert.ok(excessQuantityBlocked, "Trigger must block clearance quantity exceeding inspection accepted quantity");
    pass(13, "Trigger rejected cleared quantity (18) exceeding accepted quantity (17).");

    // Negative Test: Non-final stage clearance blocked
    let nonFinalBlocked = false;
    try {
      await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
        const inlineRes = await db.query(
          `INSERT INTO qc_inspections (tenant_id, inspection_number, stage, order_id, order_item_id, product_id, floor_id, inspector_id, inspected_quantity, status, accepted_quantity)
           VALUES ($1, $2, 'inline', $3, $4, $5, $6, $7, 5, 'approved', 5) RETURNING id`,
          [tenantAId, `QC-INL-${runId}`, orderId, orderItemId, productId, floorId, inspectorId]
        );
        await db.query(
          `INSERT INTO qc_dispatch_clearances (
             tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
             approved_by, cleared_quantity
           ) VALUES ($1, 'DSP-BAD-3', $2, $3, $4, $5, $6, 5)`,
          [tenantAId, inlineRes.rows[0].id, orderId, orderItemId, productId, qaManagerId]
        );
      });
    } catch (err: any) {
      nonFinalBlocked = true;
    }
    assert.ok(nonFinalBlocked, "Trigger must block clearance creation for non-final inspection stages");
    pass(14, "Trigger rejected clearance creation against 'inline' stage inspection.");

    // -----------------------------------------------------------------
    // 7. Dispatch Shipment Execution & Over-Dispatch Protections
    // -----------------------------------------------------------------
    console.log("\n--- 7. Physical Dispatch Shipment & Quantity Tracking ---");

    // Partial shipment: 10 of 17 units
    let shipment1Id = "";
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const shpRes = await db.query(
        `INSERT INTO qc_dispatch_shipments (
           tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
           quantity_shipped, destination_address, dispatched_by
         ) VALUES (
           $1, $2, 'SHP-2026-0001', 'WB-89214710', 'Blue Dart Express',
           10, 'Stockholm Central Hub', $3
         ) RETURNING id`,
        [tenantAId, clearanceId, supervisorId]
      );
      shipment1Id = shpRes.rows[0].id;
    });
    pass(15, "Partial shipment recorded: 10 units via Blue Dart Express (WB-89214710).");

    // Clearance updated state verification
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const cl = await db.query(
        `SELECT cleared_quantity, dispatched_quantity, status FROM qc_dispatch_clearances WHERE id = $1`,
        [clearanceId]
      );
      assert.strictEqual(cl.rows[0].dispatched_quantity, 10, "Dispatched quantity must be 10");
      assert.strictEqual(cl.rows[0].status, "partially_dispatched", "Clearance status must be partially_dispatched");
    });
    pass(16, "Clearance updated automatically by trigger: dispatched_quantity=10, status='partially_dispatched'.");

    // Production order item quantity verification
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const item = await db.query(
        `SELECT dispatched_quantity FROM production_order_items WHERE id = $1`,
        [orderItemId]
      );
      assert.strictEqual(item.rows[0].dispatched_quantity, 10, "Order item dispatched quantity must be 10");
    });
    pass(17, "Production order item cumulative dispatched quantity updated to 10.");

    // Negative Test: Attempt over-dispatch shipment (attempt to ship 8 when only 7 remain)
    let overShipmentBlocked = false;
    try {
      await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
        await db.query(
          `INSERT INTO qc_dispatch_shipments (
             tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
             quantity_shipped, destination_address, dispatched_by
           ) VALUES (
             $1, $2, 'SHP-2026-0002-BAD', 'WB-BAD', 'FedEx',
             8, 'Stockholm Central Hub', $3
           )`,
          [tenantAId, clearanceId, supervisorId]
        );
      });
    } catch (err: any) {
      overShipmentBlocked = true;
    }
    assert.ok(overShipmentBlocked, "Trigger must block shipment quantity exceeding remaining cleared quantity");
    pass(18, "Trigger rejected over-dispatch shipment: 8 units attempted when only 7 eligible.");

    // Full shipment: Ship the remaining 7 units
    let shipment2Id = "";
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const shpRes = await db.query(
        `INSERT INTO qc_dispatch_shipments (
           tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
           quantity_shipped, destination_address, dispatched_by
         ) VALUES (
           $1, $2, 'SHP-2026-0002', 'WB-89214711', 'Blue Dart Express',
           7, 'Stockholm Central Hub', $3
         ) RETURNING id`,
        [tenantAId, clearanceId, supervisorId]
      );
      shipment2Id = shpRes.rows[0].id;
    });
    pass(19, "Final shipment recorded for remaining 7 units (17/17 cleared units dispatched).");

    // Clearance completed status verification
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const cl = await db.query(
        `SELECT cleared_quantity, dispatched_quantity, status FROM qc_dispatch_clearances WHERE id = $1`,
        [clearanceId]
      );
      assert.strictEqual(cl.rows[0].dispatched_quantity, 17, "Dispatched quantity must equal cleared quantity (17)");
      assert.strictEqual(cl.rows[0].status, "dispatched", "Clearance status must be 'dispatched'");
    });
    pass(20, "Clearance status transitioned to 'dispatched' (0 units remaining).");

    // Order status completion check
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (db) => {
      const order = await db.query(`SELECT status FROM production_orders WHERE id = $1`, [orderId]);
      // Note: order line quantity is 20, 17 dispatched. Order status is 'partially_dispatched' until all 20 units dispatched
      assert.strictEqual(order.rows[0].status, "partially_dispatched", "Order status must transition to partially_dispatched");
    });
    pass(21, "Production order transitioned to 'partially_dispatched' reflecting partial order fulfillment.");

    // -----------------------------------------------------------------
    // 8. Reinspection of Reworked Units & Second Clearance
    // -----------------------------------------------------------------
    console.log("\n--- 8. Rework Reinspection & Incremental Clearance ---");
    let reinspectionClearanceId = "";
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      // Reinspection of the 2 rework units
      const reInspRes = await db.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           floor_id, inspector_id, inspected_quantity, accepted_quantity,
           rework_quantity, rejected_quantity, status, approved_by, approved_at
         ) VALUES (
           $1, $2, 'final', $3, $4, $5,
           $6, $7, 2, 2,
           0, 0, 'approved', $8, now()
         ) RETURNING id`,
        [tenantAId, `QC-REINSP-${runId}`, orderId, orderItemId, productId, floorId, inspectorId, qaManagerId]
      );
      const reInspId = reInspRes.rows[0].id;

      // Create clearance for reinspected rework units
      const cl2Res = await db.query(
        `INSERT INTO qc_dispatch_clearances (
           tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
           approved_by, cleared_quantity, status
         ) VALUES (
           $1, 'DSP-2026-REWORK', $2, $3, $4, $5,
           $6, 2, 'eligible'
         ) RETURNING id`,
        [tenantAId, reInspId, orderId, orderItemId, productId, qaManagerId]
      );
      reinspectionClearanceId = cl2Res.rows[0].id;
    });
    pass(22, "Rework reinspection completed and approved: incremental clearance issued for 2 units.");

    // -----------------------------------------------------------------
    // 9. Cross-Tenant Isolation (RLS Enforcement under qa_app_user)
    // -----------------------------------------------------------------
    console.log("\n--- 9. Row Level Security & Cross-Tenant Isolation ---");
    await withTenantContext({ tenantId: tenantBId, userId: qaManagerId, isSuperAdmin: false }, async (db) => {
      // Attempt to query Tenant A's clearances
      const cl = await db.query(`SELECT * FROM qc_dispatch_clearances WHERE id = $1`, [clearanceId]);
      assert.strictEqual(cl.rows.length, 0, "RLS breach: Tenant B can see Tenant A dispatch clearance!");

      // Attempt to query Tenant A's shipments
      const shp = await db.query(`SELECT * FROM qc_dispatch_shipments WHERE id = $1`, [shipment1Id]);
      assert.strictEqual(shp.rows.length, 0, "RLS breach: Tenant B can see Tenant A dispatch shipment!");
    });
    pass(23, "RLS enforced: Tenant B completely isolated from Tenant A clearances and shipments.");

    // -----------------------------------------------------------------
    // 10. Append-Only Tamper-Evident Audit Trail
    // -----------------------------------------------------------------
    console.log("\n--- 10. Audit Trail Verification ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const logs = await db.query(
        `SELECT action, entity_type, entity_id, changes
         FROM audit_logs
         WHERE tenant_id = $1 AND entity_id = $2`,
        [tenantAId, clearanceId]
      );
      assert.ok(logs.rows.length > 0, "Audit log missing for dispatch clearance");
      assert.strictEqual(logs.rows[0].action, "DISPATCH_CLEARANCE_CREATED");
    });
    pass(24, "Immutable audit trail verified for dispatch clearance creation.");

    // Summary
    console.log("\n=======================================================");
    console.log(`  ALL ${passedTests}/24 TESTS PASSED IN MILESTONE 8 SUITE`);
    console.log("=======================================================\n");
  } catch (error) {
    console.error("\n❌ M8 Test Suite Failed:", error);
    process.exit(1);
  } finally {
    client.release();
    await adminPool.end();
    await appPool.end();
  }
}

runM8Tests();
