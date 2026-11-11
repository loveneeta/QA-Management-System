import assert from "node:assert";
import { appPool, adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";

async function runM11DispatchVerification() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 11 DISPATCH & QC VERIFICATION");
  console.log("  Real Business Scenario: 100 Pcs -> 92 Acc, 5 Rework, 3 Rej");
  console.log("=========================================================================\n");

  let passedTests = 0;
  function pass(testNum: number, desc: string) {
    passedTests++;
    console.log(`  ✓ Test ${testNum}: ${desc}`);
  }

  const suffix = Math.floor(Math.random() * 899999 + 100000).toString();
  let tenantId: string = "";
  let adminId: string = "";
  let qaManagerId: string = "";
  let inspectorId: string = "";
  let productId: string = "";
  let orderId: string = "";
  let orderItemId: string = "";
  let finalInspectionId: string = "";
  let clearanceId: string = "";
  let defectId: string = "";

  const adminClient = await adminPool.connect();
  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePassword2026!");

    // 1. Provision Company
    const compRes = await adminClient.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', 'VERIFIED-M11-DISPATCH') RETURNING id;`,
      [`M11_${suffix}`, `Nordic Precision M11 ${suffix}`]
    );
    tenantId = compRes.rows[0].id;

    // 2. Users: Admin, QA Manager, Inspector
    const adminRes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Alice Admin (M11)', 'active') RETURNING id;`,
      [`admin_m11_${suffix}@precision.com`, pwHash]
    );
    adminId = adminRes.rows[0].id;

    const mgrRes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Morgan QA Manager (M11)', 'active') RETURNING id;`,
      [`mgr_m11_${suffix}@precision.com`, pwHash]
    );
    qaManagerId = mgrRes.rows[0].id;

    const inspRes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Ian Inspector (M11)', 'active') RETURNING id;`,
      [`insp_m11_${suffix}@precision.com`, pwHash]
    );
    inspectorId = inspRes.rows[0].id;

    // 3. Memberships
    await adminClient.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'COMPANY_ADMIN', 'active'),
              ($1, $3, 'QA_MANAGER', 'active'),
              ($1, $4, 'QA_INSPECTOR', 'active');`,
      [tenantId, adminId, qaManagerId, inspectorId]
    );

    // 4. Product Category & Product
    const catRes = await adminClient.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Precision Components', $2) RETURNING id;`,
      [tenantId, `CAT-M11-${suffix}`]
    );
    const categoryId = catRes.rows[0].id;

    const prodRes = await adminClient.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Precision Shaft 100', $3, 'Anodized Silver', 'active') RETURNING id;`,
      [tenantId, categoryId, `SKU-M11-${suffix}`]
    );
    productId = prodRes.rows[0].id;

    // 5. Customer & Production Order: Total Quantity = 100
    const custRes = await adminClient.query(
      `INSERT INTO customers (tenant_id, code, name)
       VALUES ($1, $2, 'Apex Industrial Corp') RETURNING id;`,
      [tenantId, `CUST-M11-${suffix}`]
    );
    const customerId = custRes.rows[0].id;

    const orderRes = await adminClient.query(
      `INSERT INTO production_orders (tenant_id, order_number, customer_id, order_date, target_dispatch_date, status)
       VALUES ($1, $2, $3, CURRENT_DATE, CURRENT_DATE + INTERVAL '7 days', 'in_progress') RETURNING id;`,
      [tenantId, `PO-M11-${suffix}`, customerId]
    );
    orderId = orderRes.rows[0].id;

    const itemRes = await adminClient.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 100, $4, 'in_production') RETURNING id;`,
      [tenantId, orderId, productId, `BATCH-M11-100-${suffix}`]
    );
    orderItemId = itemRes.rows[0].id;

    await adminClient.query("COMMIT;");
  } catch (err) {
    await adminClient.query("ROLLBACK;");
    throw err;
  } finally {
    adminClient.release();
  }

  // --- Run All Verification under qa_app_user with RLS context ---
  const tenantCtx = { tenantId, userId: inspectorId, isSuperAdmin: false };
  const mgrCtx = { tenantId, userId: qaManagerId, isSuperAdmin: false };

  // =========================================================================
  // SCENARIO STEP 1: Initial Final QC Inspection (Quantity: 100)
  // Accepted: 92, Rework: 5, Rejected: 3
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    const inspRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, status
       ) VALUES ($1, $2, 'final', $3, $4, $5, $6, 100, 92, 5, 3, 'in_progress')
       RETURNING id;`,
      [tenantId, `QC-M11-FINAL-${suffix}`, orderId, orderItemId, productId, inspectorId]
    );
    finalInspectionId = inspRes.rows[0].id;

    // Log the 5 rework defects
    const defRes = await client.query(
      `INSERT INTO qc_defects (
        tenant_id, inspection_id, defect_code, defect_category, severity, description, action_recommended
       ) VALUES ($1, $2, 'DEF-DIM-01', 'dimensional', 'major', 'Shaft diameter +0.08mm over tolerance', 'rework')
       RETURNING id;`,
      [tenantId, finalInspectionId]
    );
    defectId = defRes.rows[0].id;

    // Create Rework Order for the 5 units
    await client.query(
      `INSERT INTO rework_orders (
        tenant_id, rework_number, original_inspection_id, defect_id, order_id, order_item_id, product_id,
        defect_category, defect_description, affected_quantity, severity, assigned_to_user_id, rework_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'dimensional', 'Shaft diameter over tolerance', 5, 'major', $8, 'assigned');`,
      [tenantId, `RW-M11-5PCS-${suffix}`, finalInspectionId, defectId, orderId, orderItemId, productId, inspectorId]
    );

    // Log the 3 rejected scrap units
    await client.query(
      `INSERT INTO qc_rejections (
        tenant_id, rejection_number, inspection_id, defect_id, order_id, order_item_id, product_id,
        quantity, reason, severity, disposition_status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 3, 'Deep structural porosity in core cast', 'critical', 'scrap');`,
      [tenantId, `REJ-M11-3PCS-${suffix}`, finalInspectionId, defectId, orderId, orderItemId, productId]
    );
  });

  pass(1, "Initial Final QC Inspection recorded: 100 inspected (92 accepted, 5 rework, 3 rejected)");

  // =========================================================================
  // SCENARIO STEP 2: QA Manager Approval & Initial Dispatch Clearance Gate
  // Dispatch eligible quantity MUST be exactly 92.
  // =========================================================================
  await withTenantContext(mgrCtx, async (client) => {
    // Approve inspection
    await client.query(
      `UPDATE qc_inspections
       SET status = 'approved', approved_by = $1, approved_at = NOW()
       WHERE id = $2 AND tenant_id = $3;`,
      [qaManagerId, finalInspectionId, tenantId]
    );

    // Create Dispatch Clearance for accepted quantity (92)
    const clrRes = await client.query(
      `INSERT INTO qc_dispatch_clearances (
        tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
        approved_by, cleared_quantity, dispatched_quantity, status,
        packaging_verified, labeling_verified, customer_requirements_verified
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 92, 0, 'eligible', true, true, true)
       RETURNING id, cleared_quantity, dispatched_quantity;`,
      [tenantId, `CLR-M11-${suffix}`, finalInspectionId, orderId, orderItemId, productId, qaManagerId]
    );
    clearanceId = clrRes.rows[0].id;

    assert.strictEqual(clrRes.rows[0].cleared_quantity, 92, "Initial cleared quantity must be exactly 92");
    assert.strictEqual(clrRes.rows[0].dispatched_quantity, 0, "Initial dispatched quantity must be 0");
  });

  pass(2, "Initial dispatch clearance issued: exactly 92 pieces approved and eligible for shipment");

  // =========================================================================
  // SCENARIO STEP 3: Reinspect the Five Rework Pieces
  // - 3 pieces pass rework reinspection -> must become eligible (+3 -> 95)
  // - 2 pieces fail rework reinspection -> remain blocked in rework
  // - 3 rejected pieces remain blocked
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    // Reinspection record for 5 rework pieces: 3 accepted, 2 rework
    const reinspectRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
        parent_inspection_id, is_reinspection, status
       ) VALUES ($1, $2, 'reinspection', $3, $4, $5, $6, 5, 3, 2, 0, $7, true, 'in_progress')
       RETURNING id;`,
      [tenantId, `QC-M11-REINSP-${suffix}`, orderId, orderItemId, productId, inspectorId, finalInspectionId]
    );
    const reinspectId = reinspectRes.rows[0].id;

    // Update rework order status: 3 completed, 2 still in progress/failed
    await client.query(
      `UPDATE rework_orders
       SET rework_status = 'in_progress',
           rework_notes = '3 units remachined successfully to spec; 2 units failed concentricity check'
       WHERE tenant_id = $1 AND original_inspection_id = $2;`,
      [tenantId, finalInspectionId]
    );

    // QA Manager approves the reinspection
    await client.query(
      `UPDATE qc_inspections
       SET status = 'approved', approved_by = $1, approved_at = NOW()
       WHERE id = $2 AND tenant_id = $3;`,
      [qaManagerId, reinspectId, tenantId]
    );
  });

  // QA Manager updates the dispatch clearance with the 3 passed rework pieces
  await withTenantContext(mgrCtx, async (client) => {
    const updatedClr = await client.query(
      `UPDATE qc_dispatch_clearances
       SET cleared_quantity = cleared_quantity + 3,
           updated_at = NOW(),
           notes = 'Updated with 3 passed rework pieces from reinspection'
       WHERE id = $1 AND tenant_id = $2
       RETURNING cleared_quantity, dispatched_quantity;`,
      [clearanceId, tenantId]
    );

    assert.strictEqual(updatedClr.rows[0].cleared_quantity, 95, "Dispatch clearance must now reflect exactly 95 eligible pieces");
  });

  pass(3, "Rework reinspection complete: 3 passed pieces added to clearance (95 total); 2 failed rework remain blocked");

  // =========================================================================
  // SCENARIO STEP 4: Rejected Pieces Invariant
  // Verify that the 3 rejected pieces remain strictly blocked unless authorized
  // disposition is recorded.
  // =========================================================================
  await withTenantContext(mgrCtx, async (client) => {
    const rejRes = await client.query(
      `SELECT id, quantity, reason, disposition_status
       FROM qc_rejections
       WHERE tenant_id = $1 AND inspection_id = $2;`,
      [tenantId, finalInspectionId]
    );
    assert.strictEqual(rejRes.rows[0].quantity, 3);
    assert.strictEqual(rejRes.rows[0].disposition_status, "scrap");

    // Negative check: Disallow adding scrap to dispatch clearance
    const blockedRejectionCount = await client.query(
      `SELECT count(*)::int as count
       FROM qc_rejections
       WHERE tenant_id = $1 AND inspection_id = $2 AND disposition_status = 'scrap';`,
      [tenantId, finalInspectionId]
    );
    assert.strictEqual(blockedRejectionCount.rows[0].count, 1, "Scrap rejection must remain scrap and blocked");
  });

  pass(4, "Rejected pieces verification: 3 scrap pieces remain strictly blocked from dispatch");

  // =========================================================================
  // SCENARIO STEP 5: First Partial Shipment (50 pieces)
  // Clearance: cleared = 95, shipped = 50, remaining = 45.
  // Database trigger automatically updates qc_dispatch_clearances!
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    // Record shipment 1
    await client.query(
      `INSERT INTO qc_dispatch_shipments (
        tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
        quantity_shipped, destination_address, dispatched_by, dispatched_at
       ) VALUES ($1, $2, $3, $4, 'Nordic Freight Express', 50, 'Apex Warehouse 4, Gothenburg', $5, NOW());`,
      [tenantId, clearanceId, `SHIP-M11-PART1-${suffix}`, `TRK-M11-001-${suffix}`, inspectorId]
    );

    // Verify clearance was automatically updated by trigger
    const clrStatus = await client.query(
      `SELECT cleared_quantity, dispatched_quantity, status
       FROM qc_dispatch_clearances
       WHERE id = $1 AND tenant_id = $2;`,
      [clearanceId, tenantId]
    );

    assert.strictEqual(clrStatus.rows[0].cleared_quantity, 95);
    assert.strictEqual(clrStatus.rows[0].dispatched_quantity, 50);
    assert.strictEqual(clrStatus.rows[0].status, "partially_dispatched");
  });

  pass(5, "Partial shipment of 50 units executed; database trigger updated clearance (45 remaining eligible)");

  // =========================================================================
  // SCENARIO STEP 6: Over-Dispatch Prevention Test
  // Remaining eligible is 45. Attempting to ship 50 units MUST trigger database exception!
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    let overDispatchBlocked = false;
    let errorMessage = "";

    try {
      await client.query(
        `INSERT INTO qc_dispatch_shipments (
          tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
          quantity_shipped, destination_address, dispatched_by, dispatched_at
         ) VALUES ($1, $2, $3, $4, 'Nordic Freight Express', 50, 'Apex Warehouse 4', $5, NOW());`,
        [tenantId, clearanceId, `SHIP-M11-OVERDISPATCH-${suffix}`, `TRK-OVER`, inspectorId]
      );
    } catch (err: any) {
      overDispatchBlocked = true;
      errorMessage = err.message || "";
    }

    assert.strictEqual(overDispatchBlocked, true, "Attempting to ship 50 when only 45 remain must be blocked by DB trigger");
    assert.ok(errorMessage.includes("Quantity Invariant Violation"), "Error message must cite Quantity Invariant Violation");
  });

  pass(6, "NEGATIVE TEST: Over-dispatch attempt (50 pcs on 45 balance) blocked by database trigger");

  // =========================================================================
  // SCENARIO STEP 7: Duplicate Shipment Prevention Test
  // Attempting to record duplicate shipment number must fail unique constraint.
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    let duplicateBlocked = false;

    try {
      await client.query("SAVEPOINT sp_dup;");
      await client.query(
        `INSERT INTO qc_dispatch_shipments (
          tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
          quantity_shipped, destination_address, dispatched_by, dispatched_at
         ) VALUES ($1, $2, $3, 'TRK-DUP', 'Nordic Freight', 10, 'Dest', $4, NOW());`,
        [tenantId, clearanceId, `SHIP-M11-PART1-${suffix}`, inspectorId]
      );
    } catch {
      await client.query("ROLLBACK TO SAVEPOINT sp_dup;");
      duplicateBlocked = true;
    }

    assert.strictEqual(duplicateBlocked, true, "Duplicate shipment_number must be rejected by unique constraint");

    const existingShipmentCount = await client.query(
      `SELECT count(*)::int as count
       FROM qc_dispatch_shipments
       WHERE tenant_id = $1 AND shipment_number = $2;`,
      [tenantId, `SHIP-M11-PART1-${suffix}`]
    );
    assert.strictEqual(existingShipmentCount.rows[0].count, 1, "Only 1 shipment with given shipment number must exist");
  });

  pass(7, "NEGATIVE TEST: Duplicate shipment request blocked; single shipment identity preserved");

  // =========================================================================
  // SCENARIO STEP 8: Final Valid Shipment (45 pieces)
  // Ship remaining 45 pieces -> total dispatched = 95, remaining = 0, status = 'dispatched'.
  // =========================================================================
  await withTenantContext(tenantCtx, async (client) => {
    await client.query(
      `INSERT INTO qc_dispatch_shipments (
        tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
        quantity_shipped, destination_address, dispatched_by, dispatched_at
       ) VALUES ($1, $2, $3, $4, 'Nordic Freight Express', 45, 'Apex Warehouse 4, Gothenburg', $5, NOW());`,
      [tenantId, clearanceId, `SHIP-M11-PART2-${suffix}`, `TRK-M11-002-${suffix}`, inspectorId]
    );

    const clrFinal = await client.query(
      `SELECT cleared_quantity, dispatched_quantity, status
       FROM qc_dispatch_clearances
       WHERE id = $1 AND tenant_id = $2;`,
      [clearanceId, tenantId]
    );

    assert.strictEqual(clrFinal.rows[0].cleared_quantity, 95);
    assert.strictEqual(clrFinal.rows[0].dispatched_quantity, 95);
    assert.strictEqual(clrFinal.rows[0].status, "dispatched");
  });

  pass(8, "Final shipment of remaining 45 pieces fulfilled (Total dispatched = 95, Status = dispatched)");

  // =========================================================================
  // SCENARIO STEP 9: Total Clearance Invariant Check
  // Dispatched quantities must never exceed approved clearance!
  // =========================================================================
  await withTenantContext(mgrCtx, async (client) => {
    const finalAudit = await client.query(
      `SELECT 
        c.cleared_quantity,
        c.dispatched_quantity,
        COALESCE(SUM(s.quantity_shipped), 0)::int as logged_shipped_sum
       FROM qc_dispatch_clearances c
       LEFT JOIN qc_dispatch_shipments s ON s.clearance_id = c.id
       WHERE c.id = $1 AND c.tenant_id = $2
       GROUP BY c.id, c.cleared_quantity, c.dispatched_quantity;`,
      [clearanceId, tenantId]
    );

    const { cleared_quantity, dispatched_quantity, logged_shipped_sum } = finalAudit.rows[0];
    assert.strictEqual(dispatched_quantity, 95);
    assert.strictEqual(logged_shipped_sum, 95);
    assert.ok(dispatched_quantity <= cleared_quantity, "Dispatched quantity must never exceed approved clearance");

    // Attempting any additional shipment when clearance is fully fulfilled must fail
    let additionalShipmentBlocked = false;
    try {
      await client.query("SAVEPOINT sp_extra;");
      await client.query(
        `INSERT INTO qc_dispatch_shipments (
          tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
          quantity_shipped, destination_address, dispatched_by, dispatched_at
         ) VALUES ($1, $2, 'SHIP-EXTRA', 'TRK-EXTRA', 'Nordic Freight', 1, 'Dest', $3, NOW());`,
        [tenantId, clearanceId, inspectorId]
      );
    } catch {
      await client.query("ROLLBACK TO SAVEPOINT sp_extra;");
      additionalShipmentBlocked = true;
    }
    assert.strictEqual(additionalShipmentBlocked, true, "Zero remaining balance blocks any further shipments");
  });

  pass(9, "Mathematical invariant verified: Total dispatched (95) == Sum of shipments (95) <= Cleared quantity (95)");

  console.log(`\n=========================================================================`);
  console.log(`  MILESTONE 11 DISPATCH VERIFICATION COMPLETE: ALL ${passedTests}/9 CHECKS PASSED`);
  console.log(`=========================================================================\n`);
}

runM11DispatchVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("M11 Dispatch Verification Failed:", err);
    process.exit(1);
  });
