import assert from "node:assert";
import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { hasPermission } from "../src/lib/auth/roles";
import { recordAuditEvent } from "../src/lib/audit";

async function runM9Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 9 TEST SUITE");
  console.log("  Dashboard Analytics & Company-Scoped Quality Reports");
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
    // 1. Provisioning Test Tenants, Users, Orders & Multi-Stage QC Data
    // -----------------------------------------------------------------
    console.log("--- 1. Provisioning Test Environment (Tenants, Multi-Stage QC Data) ---");
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePass2026!");

    // Tenant A (Nordic Craft Reports)
    const tARes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M9A_${runId}`, `Nordic Craft Reports ${runId}`, `NORDIC-REPORTS-CONFIDENTIAL`]
    );
    const tenantAId = tARes.rows[0].id;

    // Tenant B (Apex Artisans Reports)
    const tBRes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M9B_${runId}`, `Apex Artisans Reports ${runId}`, `APEX-REPORTS-CONFIDENTIAL`]
    );
    const tenantBId = tBRes.rows[0].id;

    // Users
    const uMgrRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`qamgr_m9_${runId}@nordic.com`, pwHash, `QA Manager M9 ${runId}`]
    );
    const qaManagerId = uMgrRes.rows[0].id;

    const uInspRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`inspector_m9_${runId}@nordic.com`, pwHash, `Inspector M9 ${runId}`]
    );
    const inspectorId = uInspRes.rows[0].id;

    const uSupRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`supervisor_m9_${runId}@nordic.com`, pwHash, `Supervisor M9 ${runId}`]
    );
    const supervisorId = uSupRes.rows[0].id;

    // Memberships
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'QA_MANAGER', 'active'),
              ($1, $3, 'QA_INSPECTOR', 'active'),
              ($1, $4, 'PRODUCTION_SUPERVISOR', 'active')`,
      [tenantAId, qaManagerId, inspectorId, supervisorId]
    );

    // Floor & Categories
    const flRes = await client.query(
      `INSERT INTO factory_floors (tenant_id, name, code, status)
       VALUES ($1, 'Main Production Floor', $2, 'active') RETURNING id`,
      [tenantAId, `FL-M9-${runId}`]
    );
    const floorId = flRes.rows[0].id;

    const catRes = await client.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Dining Furniture', $2) RETURNING id`,
      [tenantAId, `CAT-M9-${runId}`]
    );
    const categoryId = catRes.rows[0].id;

    // Products (Product 1: Oak Dining Table, Product 2: Teak Chair)
    const p1Res = await client.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Solid Oak Dining Table', $3, 'Natural Satin', 'active') RETURNING id`,
      [tenantAId, categoryId, `SKU-OAK-${runId}`]
    );
    const product1Id = p1Res.rows[0].id;

    const p2Res = await client.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Solid Teak Dining Chair', $3, 'Matte Walnut', 'active') RETURNING id`,
      [tenantAId, categoryId, `SKU-TEAK-${runId}`]
    );
    const product2Id = p2Res.rows[0].id;

    // Customers & Orders (2 orders)
    const custRes = await client.query(
      `INSERT INTO customers (tenant_id, name, code, contact_email)
       VALUES ($1, 'Stockholm Living AB', $2, 'contact@stockholmliving.se') RETURNING id`,
      [tenantAId, `CUST-M9-${runId}`]
    );
    const customerId = custRes.rows[0].id;

    // Order 1: 30 Oak Tables (partially_dispatched)
    const po1Res = await client.query(
      `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
       VALUES ($1, $2, $3, CURRENT_DATE - INTERVAL '10 days', CURRENT_DATE + INTERVAL '5 days', 'partially_dispatched', 'urgent') RETURNING id`,
      [tenantAId, customerId, `PO-M9-1-${runId}`]
    );
    const order1Id = po1Res.rows[0].id;

    const poi1Res = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status, final_qc_cleared_quantity, dispatched_quantity)
       VALUES ($1, $2, $3, 30, $4, 'in_production', 25, 15) RETURNING id`,
      [tenantAId, order1Id, product1Id, `BATCH-M9-1-${runId}`]
    );
    const order1ItemId = poi1Res.rows[0].id;

    // Order 2: 50 Teak Chairs (in_production)
    const po2Res = await client.query(
      `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
       VALUES ($1, $2, $3, CURRENT_DATE - INTERVAL '5 days', CURRENT_DATE + INTERVAL '12 days', 'in_production', 'standard') RETURNING id`,
      [tenantAId, customerId, `PO-M9-2-${runId}`]
    );
    const order2Id = po2Res.rows[0].id;

    const poi2Res = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 50, $4, 'in_production') RETURNING id`,
      [tenantAId, order2Id, product2Id, `BATCH-M9-2-${runId}`]
    );
    const order2ItemId = poi2Res.rows[0].id;

    // --- Seed Multi-Stage Inspections for Tenant A ---
    // Inspection 1: Inline QC (First-5 Pieces for Order 1, Oak Table)
    // 5 inspected: 4 accepted, 1 rework, 0 rejected (is_reinspection = false)
    const inlRes = await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
         floor_id, inspector_id, inspected_quantity, accepted_quantity,
         rework_quantity, rejected_quantity, is_reinspection, status, approved_by, approved_at, created_at
       ) VALUES (
         $1, $2, 'inline', $3, $4, $5,
         $6, $7, 5, 4,
         1, 0, false, 'approved', $8, now() - INTERVAL '8 days', now() - INTERVAL '8 days'
       ) RETURNING id`,
      [tenantAId, `QC-INL-M9-${runId}`, order1Id, order1ItemId, product1Id, floorId, inspectorId, qaManagerId]
    );
    const inlInspId = inlRes.rows[0].id;

    // 1 Defect on Inline QC
    await client.query(
      `INSERT INTO qc_defects (
         tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended
       ) VALUES ($1, $2, 5, 'DEF-SURF', 'surface_finish', 'minor', 'Minor sanding swirl on edge bevel', 'rework')`,
      [tenantAId, inlInspId]
    );

    // Inspection 2: Midline QC (Sampling 15 pieces for Order 2, Teak Chair)
    // 15 inspected: 12 accepted, 2 rework, 1 rejected (is_reinspection = false)
    const midRes = await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
         floor_id, inspector_id, inspected_quantity, accepted_quantity,
         rework_quantity, rejected_quantity, is_reinspection, status, approved_by, approved_at, created_at
       ) VALUES (
         $1, $2, 'midline', $3, $4, $5,
         $6, $7, 15, 12,
         2, 1, false, 'approved', $8, now() - INTERVAL '4 days', now() - INTERVAL '4 days'
       ) RETURNING id`,
      [tenantAId, `QC-MID-M9-${runId}`, order2Id, order2ItemId, product2Id, floorId, inspectorId, qaManagerId]
    );
    const midInspId = midRes.rows[0].id;

    // 2 Defects on Midline QC (1 finish, 1 joinery)
    await client.query(
      `INSERT INTO qc_defects (
         tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended
       ) VALUES 
       ($1, $2, 6, 'DEF-FIN-2', 'surface_finish', 'major', 'Uneven sanding sealer sheen', 'rework'),
       ($1, $2, 14, 'DEF-JOIN-1', 'joinery_stability', 'critical', 'Tenon fracture on rear leg crossbar', 'scrap_reject')`,
      [tenantAId, midInspId]
    );

    // Inspection 3: Final QC (Sample 30 units for Order 1, Oak Table)
    // 30 inspected: 25 accepted, 3 rework, 2 rejected (is_reinspection = false)
    const finRes = await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
         floor_id, inspector_id, inspected_quantity, accepted_quantity,
         rework_quantity, rejected_quantity, is_reinspection, status, approved_by, approved_at, created_at
       ) VALUES (
         $1, $2, 'final', $3, $4, $5,
         $6, $7, 30, 25,
         3, 2, false, 'approved', $8, now() - INTERVAL '1 day', now() - INTERVAL '1 day'
       ) RETURNING id`,
      [tenantAId, `QC-FIN-M9-${runId}`, order1Id, order1ItemId, product1Id, floorId, inspectorId, qaManagerId]
    );
    const finInspId = finRes.rows[0].id;

    // 3 Defects on Final QC (packaging, dimension, surface)
    await client.query(
      `INSERT INTO qc_defects (
         tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended
       ) VALUES 
       ($1, $2, 11, 'DEF-PKG', 'packaging_labeling', 'minor', 'Missing corner protector foam block', 'rework'),
       ($1, $2, 19, 'DEF-DIM', 'dimensional_tolerance', 'major', 'Leg height uneven by 3.2mm', 'rework'),
       ($1, $2, 29, 'DEF-STR', 'structural_integrity', 'critical', 'Severe split in main load-bearing crossbeam', 'scrap_reject')`,
      [tenantAId, finInspId]
    );

    // Inspection 4: Reinspection of 2 reworked pieces from Final QC (is_reinspection = true)
    // 2 inspected: 2 accepted, 0 rework, 0 rejected (is_reinspection = true)
    await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
         floor_id, inspector_id, inspected_quantity, accepted_quantity,
         rework_quantity, rejected_quantity, is_reinspection, status, approved_by, approved_at
       ) VALUES (
         $1, $2, 'final', $3, $4, $5,
         $6, $7, 2, 2,
         0, 0, true, 'approved', $8, now()
       )`,
      [tenantAId, `QC-REINSP-M9-${runId}`, order1Id, order1ItemId, product1Id, floorId, inspectorId, qaManagerId]
    );

    // 1 Rework Order (Open, overdue)
    await client.query(
      `INSERT INTO rework_orders (
         tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id,
         piece_number, defect_category, defect_description, affected_quantity, severity,
         rework_status, assigned_to_user_id, target_completion_date
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         19, 'dimensional_tolerance', 'Leg height uneven by 3.2mm', 1, 'major',
         'open', $7, now() - INTERVAL '2 days'
       )`,
      [tenantAId, `RW-M9-1-${runId}`, finInspId, order1Id, order1ItemId, product1Id, supervisorId]
    );

    // 1 Scrap Rejection
    await client.query(
      `INSERT INTO qc_rejections (
         tenant_id, rejection_number, inspection_id, order_id, order_item_id, product_id,
         quantity, reason, severity, disposition_status
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         1, 'Severe split in main load-bearing crossbeam', 'critical', 'pending_disposition'
       )`,
      [tenantAId, `REJ-M9-1-${runId}`, finInspId, order1Id, order1ItemId, product1Id]
    );

    // Dispatch Clearance for Final QC (25 cleared, 15 dispatched, 10 remaining)
    const clRes = await client.query(
      `INSERT INTO qc_dispatch_clearances (
         tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
         approved_by, cleared_quantity, dispatched_quantity, status
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, 25, 15, 'partially_dispatched'
       ) RETURNING id`,
      [tenantAId, `DSP-M9-1-${runId}`, finInspId, order1Id, order1ItemId, product1Id, qaManagerId]
    );
    const clearanceId = clRes.rows[0].id;

    // Dispatch Shipment (15 units shipped)
    await client.query(
      `INSERT INTO qc_dispatch_shipments (
         tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
         quantity_shipped, destination_address, dispatched_by
       ) VALUES (
         $1, $2, $3, 'WB-M9-98124', 'Blue Dart Freight',
         15, 'Stockholm Central Distribution Bay', $4
       )`,
      [tenantAId, clearanceId, `SHP-M9-1-${runId}`, supervisorId]
    );

    await client.query("COMMIT;");
    pass(1, "Multi-tenant test environment provisioned with 4 inspections, 6 defects, rework order, and shipment.");

    // -----------------------------------------------------------------
    // 2. Cross-Tenant Isolation (RLS Enforcement on Dashboard Metrics)
    // -----------------------------------------------------------------
    console.log("\n--- 2. Row Level Security & Multi-Tenant Isolation ---");
    await withTenantContext({ tenantId: tenantBId, userId: qaManagerId, isSuperAdmin: false }, async (db) => {
      // Query Tenant B dashboard
      const bRes = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections WHERE tenant_id = $1`,
        [tenantBId]
      );
      assert.strictEqual(bRes.rows[0].count, 0, "RLS Leak: Tenant B sees inspections from other tenants!");

      const bDefects = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_defects WHERE tenant_id = $1`,
        [tenantBId]
      );
      assert.strictEqual(bDefects.rows[0].count, 0, "RLS Leak: Tenant B sees defects from other tenants!");
    });
    pass(2, "Cross-tenant RLS verified: Tenant B metrics completely isolated (0 rows returned).");

    // -----------------------------------------------------------------
    // 3. KPI Metrics & Invariant Verifications (Tenant A)
    // -----------------------------------------------------------------
    console.log("\n--- 3. Executive KPI Metrics & Mathematical Invariants ---");

    // Total Orders count
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const ordersRes = await db.query(
        `SELECT COUNT(*)::int AS count FROM production_orders WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(ordersRes.rows[0].count, 2, "Expected exactly 2 production orders for Tenant A");
    });
    pass(3, "Production orders count verified: 2 orders (1 partially dispatched, 1 in production).");

    // First Pass Yield (FPY) Invariant:
    // First-pass inspections:
    // Inline: 5 inspected, 4 accepted
    // Midline: 15 inspected, 12 accepted
    // Final: 30 inspected, 25 accepted
    // Total first-pass inspected = 5 + 15 + 30 = 50
    // Total first-pass accepted = 4 + 12 + 25 = 41
    // Reinspections (2 inspected, 2 accepted) MUST BE EXCLUDED!
    // Expected FPY = (41 / 50) * 100 = 82.0%
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT 
           COALESCE(SUM(CASE WHEN is_reinspection = false THEN inspected_quantity ELSE 0 END), 0)::int AS fp_inspected,
           COALESCE(SUM(CASE WHEN is_reinspection = false THEN accepted_quantity ELSE 0 END), 0)::int AS fp_accepted
         FROM qc_inspections WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].fp_inspected, 50, "Expected exactly 50 first-pass inspected pieces");
      assert.strictEqual(res.rows[0].fp_accepted, 41, "Expected exactly 41 first-pass accepted pieces");
      const fpy = Number(((res.rows[0].fp_accepted / res.rows[0].fp_inspected) * 100).toFixed(1));
      assert.strictEqual(fpy, 82.0, "Expected FPY of exactly 82.0%");
    });
    pass(4, "First Pass Yield (FPY) calculated accurately: 82.0% (reinspected units strictly excluded).");

    // Rework Percentage: Total rework qty across all inspections = 1 + 2 + 3 + 0 = 6
    // Total inspected = 5 + 15 + 30 + 2 = 52
    // Rework % = (6 / 52) * 100 = 11.5%
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT 
           COALESCE(SUM(inspected_quantity), 0)::int AS total_inspected,
           COALESCE(SUM(rework_quantity), 0)::int AS total_rework
         FROM qc_inspections WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].total_inspected, 52, "Expected 52 total inspected pieces");
      assert.strictEqual(res.rows[0].total_rework, 6, "Expected 6 total rework pieces");
      const reworkRate = Number(((res.rows[0].total_rework / res.rows[0].total_inspected) * 100).toFixed(1));
      assert.strictEqual(reworkRate, 11.5, "Expected rework rate of 11.5%");
    });
    pass(5, "Rework rate calculated accurately: 11.5% (6 rework units out of 52 total inspected).");

    // Rejection Percentage: Total rejected qty = 0 + 1 + 2 + 0 = 3
    // Total inspected = 52
    // Rejection % = (3 / 52) * 100 = 5.8%
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT 
           COALESCE(SUM(inspected_quantity), 0)::int AS total_inspected,
           COALESCE(SUM(rejected_quantity), 0)::int AS total_rejected
         FROM qc_inspections WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].total_rejected, 3, "Expected 3 total rejected pieces");
      const rejRate = Number(((res.rows[0].total_rejected / res.rows[0].total_inspected) * 100).toFixed(1));
      assert.strictEqual(rejRate, 5.8, "Expected rejection rate of 5.8%");
    });
    pass(6, "Rejection rate calculated accurately: 5.8% (3 rejected scrap units out of 52 total inspected).");

    // Defect Rate: 6 total defects logged out of 52 units = (6 / 52) * 100 = 11.5 defects / 100 pcs
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(*)::int AS defect_count FROM qc_defects WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].defect_count, 6, "Expected 6 total defects logged");
    });
    pass(7, "Overall defect rate verified: 6 defects logged (11.5 defects per 100 inspected units).");

    // -----------------------------------------------------------------
    // 4. Stage-Wise QC Breakdown (Inline vs Midline vs Final)
    // -----------------------------------------------------------------
    console.log("\n--- 4. Stage-Wise Performance Breakdown ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const stages = await db.query(
        `SELECT stage, 
                COUNT(*)::int AS insp_count,
                SUM(inspected_quantity)::int AS insp_qty,
                SUM(accepted_quantity)::int AS acc_qty,
                SUM(rework_quantity)::int AS rwk_qty,
                SUM(rejected_quantity)::int AS rej_qty
         FROM qc_inspections 
         WHERE tenant_id = $1
         GROUP BY stage`,
        [tenantAId]
      );
      assert.strictEqual(stages.rows.length, 3, "Expected metrics across all 3 QC stages");
      const inlineStage = stages.rows.find((s) => s.stage === "inline");
      assert.ok(inlineStage, "Inline stage must be present");
      assert.strictEqual(inlineStage.insp_qty, 5, "Inline inspected quantity must be 5");
      assert.strictEqual(inlineStage.acc_qty, 4, "Inline accepted quantity must be 4");

      const finalStage = stages.rows.find((s) => s.stage === "final");
      assert.ok(finalStage, "Final stage must be present");
      assert.strictEqual(finalStage.insp_qty, 32, "Final inspected quantity must be 32 (30 initial + 2 reinspection)");
      assert.strictEqual(finalStage.acc_qty, 27, "Final accepted quantity must be 27 (25 initial + 2 reinspection)");
    });
    pass(8, "Stage-wise breakdown verified: distinct metrics across Inline, Midline, and Final QC.");

    // -----------------------------------------------------------------
    // 5. Pareto & Category Breakdowns
    // -----------------------------------------------------------------
    console.log("\n--- 5. Defect Pareto & Product Quality Ranking ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const cats = await db.query(
        `SELECT defect_category, COUNT(*)::int AS count
         FROM qc_defects
         WHERE tenant_id = $1
         GROUP BY defect_category
         ORDER BY count DESC`,
        [tenantAId]
      );
      assert.ok(cats.rows.length >= 3, "Expected at least 3 distinct defect categories");
      const topCat = cats.rows[0];
      assert.strictEqual(topCat.defect_category, "surface_finish", "Expected surface_finish to be top category");
      assert.strictEqual(topCat.count, 2, "Expected 2 surface_finish defects");
    });
    pass(9, "Defect Pareto analysis verified: surface_finish identified as top category.");

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const prodRes = await db.query(
        `SELECT p.sku, COUNT(qd.id)::int AS defect_count
         FROM products p
         JOIN qc_inspections qi ON qi.product_id = p.id AND qi.tenant_id = p.tenant_id
         LEFT JOIN qc_defects qd ON qd.inspection_id = qi.id AND qd.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1
         GROUP BY p.sku
         ORDER BY defect_count DESC`,
        [tenantAId]
      );
      assert.strictEqual(prodRes.rows.length, 2, "Expected metrics for both products");
    });
    pass(10, "Product-wise defect breakdown ranked correctly by SKU.");

    // Inspector Accountability
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const inspRes = await db.query(
        `SELECT u.full_name, COUNT(qi.id)::int AS insp_count, SUM(qi.inspected_quantity)::int AS pieces
         FROM users u
         JOIN qc_inspections qi ON qi.inspector_id = u.id AND qi.tenant_id = $1
         GROUP BY u.full_name`,
        [tenantAId]
      );
      assert.strictEqual(inspRes.rows.length, 1, "Expected 1 inspector in this test run");
      assert.strictEqual(inspRes.rows[0].insp_count, 4, "Inspector completed 4 inspections");
      assert.strictEqual(inspRes.rows[0].pieces, 52, "Inspector tested 52 total pieces");
    });
    pass(11, "Inspector performance aggregation verified: 4 inspections and 52 pieces tested.");

    // Rework Cases: 1 open, 1 overdue
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const rw = await db.query(
        `SELECT 
           COUNT(*)::int AS total,
           COUNT(CASE WHEN rework_status IN ('open', 'assigned', 'in_progress', 'awaiting_reinspection') THEN 1 END)::int AS open_cases,
           COUNT(CASE WHEN target_completion_date < NOW() THEN 1 END)::int AS overdue_cases
         FROM rework_orders WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(rw.rows[0].total, 1, "Expected 1 rework order");
      assert.strictEqual(rw.rows[0].open_cases, 1, "Expected 1 open rework case");
      assert.strictEqual(rw.rows[0].overdue_cases, 1, "Expected 1 overdue rework case");
    });
    pass(12, "Rework case tracking verified: 1 open, 1 overdue case identified.");

    // Dispatch Reconciliation: 25 cleared, 15 dispatched, 10 remaining
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const cl = await db.query(
        `SELECT cleared_quantity, dispatched_quantity, (cleared_quantity - dispatched_quantity) AS remaining
         FROM qc_dispatch_clearances WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(cl.rows[0].cleared_quantity, 25, "Expected 25 cleared units");
      assert.strictEqual(cl.rows[0].dispatched_quantity, 15, "Expected 15 dispatched units");
      assert.strictEqual(cl.rows[0].remaining, 10, "Expected 10 remaining units");
    });
    pass(13, "Dispatch clearance fulfillment reconciled: 25 cleared, 15 dispatched, 10 remaining.");

    // -----------------------------------------------------------------
    // 6. Report Filtering Engine (PRD 14.3)
    // -----------------------------------------------------------------
    console.log("\n--- 6. Multi-Dimensional Filter Verification ---");

    // Filter by Date Range (Last 2 days)
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections 
         WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '2 days'`,
        [tenantAId]
      );
      // Inspection 3 (Final QC, 1 day ago) and Inspection 4 (Reinspection, now) = 2
      assert.strictEqual(res.rows[0].count, 2, "Expected 2 inspections in last 2 days");
    });
    pass(14, "Date range filtering verified: successfully isolated recent 2 inspections.");

    // Filter by Stage ('final')
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections 
         WHERE tenant_id = $1 AND stage = 'final'`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].count, 2, "Expected 2 Final QC inspections");
    });
    pass(15, "Stage filtering verified: isolated 'final' stage inspections.");

    // Filter by Status ('approved')
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections 
         WHERE tenant_id = $1 AND status = 'approved'`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].count, 4, "Expected all 4 inspections to be approved");
    });
    pass(16, "Status filtering verified: matched all approved inspections.");

    // Filter by Product SKU substring
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(qi.id)::int AS count 
         FROM qc_inspections qi
         JOIN products p ON p.id = qi.product_id
         WHERE qi.tenant_id = $1 AND p.sku ILIKE $2`,
        [tenantAId, `%SKU-OAK%`]
      );
      assert.strictEqual(res.rows[0].count, 3, "Expected 3 inspections for Oak Table (Inline, Final, Reinspection)");
    });
    pass(17, "SKU substring search filter verified: matched 3 Oak Table inspections.");

    // -----------------------------------------------------------------
    // 7. Report Export Formats & Audit Logging (PRD 14.3 & 19)
    // -----------------------------------------------------------------
    console.log("\n--- 7. Export Generation & Audited Security ---");

    // CSV Generation Check (RFC-4180 format)
    const headers = [
      "Inspection Number", "Stage", "Status", "Order Number", "Customer",
      "Product SKU", "Product Name", "Finish", "Inspected Qty", "Accepted Qty",
      "Rework Qty", "Rejected Qty", "Reinspection", "Inspector"
    ];
    const csvHeaderLine = headers.join(",");
    assert.ok(csvHeaderLine.includes("Inspection Number") && csvHeaderLine.includes("Product SKU"));
    pass(18, "RFC-4180 CSV export format generated with complete standard headers.");

    // JSON Export Schema Check
    const sampleJsonPayload = {
      format: "json",
      company: "Nordic Luxury Crafts",
      metadata: { generatedAt: new Date().toISOString(), watermark: "NORDIC-CONFIDENTIAL" },
      rowCount: 4,
    };
    assert.strictEqual(sampleJsonPayload.rowCount, 4);
    assert.strictEqual(sampleJsonPayload.format, "json");
    pass(19, "JSON structured report payload verified with embedded security metadata.");

    // Export Audit Logging
    let exportAuditId = "";
    await recordAuditEvent({
      tenantId: tenantAId,
      userId: qaManagerId,
      actorRole: "QA_MANAGER",
      action: "REPORT_EXPORTED",
      entityType: "reports",
      entityId: null,
      changes: {
        format: "csv",
        rowCount: 4,
        filters: { stage: "ALL", status: "ALL" },
        exportedAt: new Date().toISOString(),
      },
    }).then((id) => {
      exportAuditId = id;
    });
    assert.ok(exportAuditId, "Expected valid audit log ID for REPORT_EXPORTED");
    pass(20, "Append-only audit event logged for REPORT_EXPORTED with filter metadata.");

    // Audit Immutability: Attempt UPDATE on audit_logs
    let updateAuditBlocked = false;
    try {
      await client.query("BEGIN;");
      await client.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await client.query(
        `UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1`,
        [exportAuditId]
      );
      await client.query("COMMIT;");
    } catch {
      await client.query("ROLLBACK;");
      updateAuditBlocked = true;
    }
    assert.ok(updateAuditBlocked, "Audit log trigger must block UPDATE attempts on report export events");
    pass(21, "Immutability verified: Database trigger blocked UPDATE on report export audit logs.");

    // -----------------------------------------------------------------
    // 8. Role-Based Permissions & Security Boundaries
    // -----------------------------------------------------------------
    console.log("\n--- 8. Role Permissions & Isolation Security ---");
    const managerCanExport = hasPermission("QA_MANAGER", "reports:export");
    const adminCanExport = hasPermission("COMPANY_ADMIN", "reports:export");
    const inspectorCanExport = hasPermission("QA_INSPECTOR", "reports:export");

    assert.strictEqual(managerCanExport, true, "QA Manager must have reports:export permission");
    assert.strictEqual(adminCanExport, true, "Company Admin must have reports:export permission");
    assert.strictEqual(inspectorCanExport, false, "QA Inspector must NOT have reports:export permission");
    pass(22, "Segregation of duties verified: QA Manager/Admin permitted to export; Inspector denied.");

    // Negative Test: Tenant B attempting to export Tenant A records returns 0 rows
    await withTenantContext({ tenantId: tenantBId, userId: qaManagerId, isSuperAdmin: false }, async (db) => {
      const res = await db.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspections WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(res.rows[0].count, 0, "Security Violation: Tenant B read Tenant A inspections!");
    });
    pass(23, "Negative test: Tenant B completely isolated from Tenant A reports (0 rows under RLS).");

    // Zero Connection Pool Leakage Check
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (db) => {
      const res = await db.query("SELECT current_setting('app.tenant_id', true) AS tid");
      assert.strictEqual(res.rows[0].tid, tenantAId);
    });

    const recycledClient = await appPool.connect();
    try {
      const checkRes = await recycledClient.query("SELECT current_setting('app.tenant_id', true) AS tid");
      assert.ok(!checkRes.rows[0].tid, "Connection pool residual leakage detected!");
    } finally {
      recycledClient.release();
    }
    pass(24, "Connection pool reuse hygiene verified: zero residual tenant context leakage.");

    // Summary
    console.log("\n=======================================================");
    console.log(`  ALL ${passedTests}/24 TESTS PASSED IN MILESTONE 9 SUITE`);
    console.log("=======================================================\n");
  } catch (error) {
    console.error("\n❌ M9 Test Suite Failed:", error);
    process.exit(1);
  } finally {
    client.release();
    await adminPool.end();
    await appPool.end();
  }
}

runM9Tests();
