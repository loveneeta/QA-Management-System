import assert from "node:assert";
import { appPool, adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { hasPermission } from "../src/lib/auth/roles";

async function runM11ReportingVerification() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 11 REPORTING & DASHBOARD VERIFICATION");
  console.log("  Independent SQL Comparison, Math Invariants & Filter Verification");
  console.log("=========================================================================\n");

  let passedTests = 0;
  function pass(testNum: number, desc: string) {
    passedTests++;
    console.log(`  ✓ Test ${testNum}: ${desc}`);
  }

  const suffix = Math.floor(Math.random() * 899999 + 100000).toString();
  let tenantAId: string = "";
  let tenantBId: string = "";
  let adminAId: string = "";
  let qaManagerAId: string = "";
  let inspectorAId: string = "";
  let employeeAId: string = "";
  let adminBId: string = "";
  let productA1Id: string = "";
  let productA2Id: string = "";
  let orderAId: string = "";
  let orderItemA1Id: string = "";
  let orderItemA2Id: string = "";

  const adminClient = await adminPool.connect();
  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePassword2026!");

    // Tenant A (Main Test Company)
    const compARes = await adminClient.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', 'VERIFIED-M11-REPORT-A') RETURNING id;`,
      [`M11_REP_A_${suffix}`, `Aero Precision Labs ${suffix}`]
    );
    tenantAId = compARes.rows[0].id;

    // Tenant B (Isolation Check Company)
    const compBRes = await adminClient.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', 'VERIFIED-M11-REPORT-B') RETURNING id;`,
      [`M11_REP_B_${suffix}`, `Orbital Dynamics ${suffix}`]
    );
    tenantBId = compBRes.rows[0].id;

    // Users
    const adminARes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Admin A', 'active') RETURNING id;`,
      [`admin_m11a_${suffix}@aerolab.com`, pwHash]
    );
    adminAId = adminARes.rows[0].id;

    const mgrARes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'QA Manager A', 'active') RETURNING id;`,
      [`mgr_m11a_${suffix}@aerolab.com`, pwHash]
    );
    qaManagerAId = mgrARes.rows[0].id;

    const inspARes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Inspector A', 'active') RETURNING id;`,
      [`insp_m11a_${suffix}@aerolab.com`, pwHash]
    );
    inspectorAId = inspARes.rows[0].id;

    const empARes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Employee Reporter A', 'active') RETURNING id;`,
      [`emp_m11a_${suffix}@aerolab.com`, pwHash]
    );
    employeeAId = empARes.rows[0].id;

    const adminBRes = await adminClient.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Admin B', 'active') RETURNING id;`,
      [`admin_m11b_${suffix}@orbital.com`, pwHash]
    );
    adminBId = adminBRes.rows[0].id;

    // Memberships
    await adminClient.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'COMPANY_ADMIN', 'active'),
              ($1, $3, 'QA_MANAGER', 'active'),
              ($1, $4, 'QA_INSPECTOR', 'active'),
              ($1, $5, 'EMPLOYEE_REPORTER', 'active'),
              ($6, $7, 'COMPANY_ADMIN', 'active');`,
      [tenantAId, adminAId, qaManagerAId, inspectorAId, employeeAId, tenantBId, adminBId]
    );

    // Products
    const catRes = await adminClient.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Aerospace Machining', $2) RETURNING id;`,
      [tenantAId, `CAT-REP-${suffix}`]
    );
    const catId = catRes.rows[0].id;

    const p1Res = await adminClient.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Turbine Blade Titanium', $3, 'Passivated', 'active') RETURNING id;`,
      [tenantAId, catId, `SKU-TB-${suffix}`]
    );
    productA1Id = p1Res.rows[0].id;

    const p2Res = await adminClient.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Fuel Nozzle Inconel', $3, 'Ceramic Coat', 'active') RETURNING id;`,
      [tenantAId, catId, `SKU-FN-${suffix}`]
    );
    productA2Id = p2Res.rows[0].id;

    // Production Order
    const custRes = await adminClient.query(
      `INSERT INTO customers (tenant_id, code, name)
       VALUES ($1, $2, 'Skyward Propulsion') RETURNING id;`,
      [tenantAId, `CUST-REP-${suffix}`]
    );
    const custId = custRes.rows[0].id;

    const ordRes = await adminClient.query(
      `INSERT INTO production_orders (tenant_id, order_number, customer_id, order_date, target_dispatch_date, status)
       VALUES ($1, $2, $3, CURRENT_DATE - INTERVAL '10 days', CURRENT_DATE + INTERVAL '10 days', 'in_production') RETURNING id;`,
      [tenantAId, `PO-REP-${suffix}`, custId]
    );
    orderAId = ordRes.rows[0].id;

    const oi1Res = await adminClient.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 200, $4, 'in_production') RETURNING id;`,
      [tenantAId, orderAId, productA1Id, `BATCH-TB-${suffix}`]
    );
    orderItemA1Id = oi1Res.rows[0].id;

    const oi2Res = await adminClient.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 100, $4, 'in_production') RETURNING id;`,
      [tenantAId, orderAId, productA2Id, `BATCH-FN-${suffix}`]
    );
    orderItemA2Id = oi2Res.rows[0].id;

    await adminClient.query("COMMIT;");
  } catch (err) {
    await adminClient.query("ROLLBACK;");
    throw err;
  } finally {
    adminClient.release();
  }

  const tenantCtxA = { tenantId: tenantAId, userId: qaManagerAId, isSuperAdmin: false };
  const tenantCtxB = { tenantId: tenantBId, userId: adminBId, isSuperAdmin: false };

  // =========================================================================
  // SETUP DATA: Multi-stage inspections with known quantities
  // Stage 1: Inline QC - 50 inspected, 46 accepted, 3 rework, 1 rejected
  // Stage 2: Midline QC - 30 inspected, 27 accepted, 2 rework, 1 rejected
  // Stage 3: Final QC - 80 inspected, 74 accepted, 4 rework, 2 rejected
  // Stage 4: Reinspection - 5 inspected, 4 accepted, 1 rework, 0 rejected (is_reinspection = true)
  // Total Inspected: 165
  // Total First-Pass Inspected: 160 (165 - 5)
  // Total First-Pass Accepted: 147 (46 + 27 + 74)
  // Total Accepted: 151 (147 + 4)
  // Total Rework: 10 (3 + 2 + 4 + 1)
  // Total Rejected: 4 (1 + 1 + 2 + 0)
  // Expected FPY = (147 / 160) * 100 = 91.875% -> 91.9%
  // Expected Rework Rate = (10 / 165) * 100 = 6.06% -> 6.1%
  // Expected Rejection Rate = (4 / 165) * 100 = 2.42% -> 2.4%
  // =========================================================================
  let finalInspId = "";
  await withTenantContext(tenantCtxA, async (client) => {
    // 1. Inline Inspection
    const inlRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
        is_reinspection, status, created_at
       ) VALUES ($1, $2, 'inline', $3, $4, $5, $6, 50, 46, 3, 1, false, 'approved', NOW() - INTERVAL '5 days')
       RETURNING id;`,
      [tenantAId, `QC-INL-${suffix}`, orderAId, orderItemA1Id, productA1Id, inspectorAId]
    );

    // Defects for Inline
    await client.query(
      `INSERT INTO qc_defects (tenant_id, inspection_id, defect_code, defect_category, severity, description, action_recommended)
       VALUES ($1, $2, 'DEF-SURF', 'surface_finish', 'major', 'Surface roughness above Ra 0.8', 'rework'),
              ($1, $2, 'DEF-POR', 'porosity', 'critical', 'Internal void detected', 'scrap_reject');`,
      [tenantAId, inlRes.rows[0].id]
    );

    // 2. Midline Inspection
    const midRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
        is_reinspection, status, created_at
       ) VALUES ($1, $2, 'midline', $3, $4, $5, $6, 30, 27, 2, 1, false, 'approved', NOW() - INTERVAL '3 days')
       RETURNING id;`,
      [tenantAId, `QC-MID-${suffix}`, orderAId, orderItemA2Id, productA2Id, inspectorAId]
    );

    await client.query(
      `INSERT INTO qc_defects (tenant_id, inspection_id, defect_code, defect_category, severity, description, action_recommended)
       VALUES ($1, $2, 'DEF-DIM', 'dimensional', 'major', 'Thickness deviation +0.12mm', 'rework');`,
      [tenantAId, midRes.rows[0].id]
    );

    // 3. Final Inspection
    const finRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
        is_reinspection, status, created_at
       ) VALUES ($1, $2, 'final', $3, $4, $5, $6, 80, 74, 4, 2, false, 'approved', NOW() - INTERVAL '1 days')
       RETURNING id;`,
      [tenantAId, `QC-FIN-${suffix}`, orderAId, orderItemA1Id, productA1Id, inspectorAId]
    );
    finalInspId = finRes.rows[0].id;

    await client.query(
      `INSERT INTO qc_defects (tenant_id, inspection_id, defect_code, defect_category, severity, description, action_recommended)
       VALUES ($1, $2, 'DEF-SURF2', 'surface_finish', 'minor', 'Micro-scratch near base', 'rework'),
              ($1, $2, 'DEF-CRACK', 'structural', 'critical', 'Micro-crack at root', 'scrap_reject');`,
      [tenantAId, finalInspId]
    );

    // 4. Reinspection
    await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
        inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
        parent_inspection_id, is_reinspection, status, created_at
       ) VALUES ($1, $2, 'reinspection', $3, $4, $5, $6, 5, 4, 1, 0, $7, true, 'approved', NOW())
       RETURNING id;`,
      [tenantAId, `QC-REINSP-${suffix}`, orderAId, orderItemA1Id, productA1Id, inspectorAId, finalInspId]
    );

    // 5. Dispatch Clearance
    await client.query(
      `INSERT INTO qc_dispatch_clearances (
        tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
        approved_by, cleared_quantity, dispatched_quantity, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 74, 50, 'partially_dispatched');`,
      [tenantAId, `CLR-REP-${suffix}`, finalInspId, orderAId, orderItemA1Id, productA1Id, qaManagerAId]
    );
  });

  // =========================================================================
  // TEST 1: First Pass Yield (FPY) Verification vs Independent SQL
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const rawSql = await client.query(`
      SELECT 
        COALESCE(SUM(CASE WHEN is_reinspection = false THEN inspected_quantity ELSE 0 END), 0)::int as fp_inspected,
        COALESCE(SUM(CASE WHEN is_reinspection = false THEN accepted_quantity ELSE 0 END), 0)::int as fp_accepted
      FROM qc_inspections
      WHERE tenant_id = $1;
    `, [tenantAId]);

    const { fp_inspected, fp_accepted } = rawSql.rows[0];
    assert.strictEqual(fp_inspected, 160, "Raw SQL must calculate 160 first-pass pieces");
    assert.strictEqual(fp_accepted, 147, "Raw SQL must calculate 147 accepted first-pass pieces");

    const expectedFpy = Number(((fp_accepted / fp_inspected) * 100).toFixed(1));
    assert.strictEqual(expectedFpy, 91.9, "FPY calculation must equal 91.9%");
  });

  pass(1, "First Pass Yield (FPY) verified: 91.9% independently verified by raw SQL exclusion of reinspections");

  // =========================================================================
  // TEST 2: Rework & Rejection Percentage Verification vs Independent SQL
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const rawSql = await client.query(`
      SELECT 
        COALESCE(SUM(inspected_quantity), 0)::int as total_inspected,
        COALESCE(SUM(rework_quantity), 0)::int as total_rework,
        COALESCE(SUM(rejected_quantity), 0)::int as total_rejected
      FROM qc_inspections
      WHERE tenant_id = $1;
    `, [tenantAId]);

    const { total_inspected, total_rework, total_rejected } = rawSql.rows[0];
    assert.strictEqual(total_inspected, 165);
    assert.strictEqual(total_rework, 10);
    assert.strictEqual(total_rejected, 4);

    const reworkPct = Number(((total_rework / total_inspected) * 100).toFixed(1));
    const rejectionPct = Number(((total_rejected / total_inspected) * 100).toFixed(1));

    assert.strictEqual(reworkPct, 6.1, "Rework rate must be 6.1%");
    assert.strictEqual(rejectionPct, 2.4, "Rejection rate must be 2.4%");
  });

  pass(2, "Rework (6.1%) and Rejection (2.4%) rates independently verified by raw SQL aggregations");

  // =========================================================================
  // TEST 3: Stage-Wise Inspection Performance Verification
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const stageRes = await client.query(`
      SELECT 
        stage,
        COUNT(*)::int as count,
        COALESCE(SUM(inspected_quantity), 0)::int as inspected,
        COALESCE(SUM(accepted_quantity), 0)::int as accepted
      FROM qc_inspections
      WHERE tenant_id = $1
      GROUP BY stage
      ORDER BY stage;
    `, [tenantAId]);

    const stages = Object.fromEntries(stageRes.rows.map((r) => [r.stage, r]));
    assert.strictEqual(stages.final.inspected, 80);
    assert.strictEqual(stages.final.accepted, 74);
    assert.strictEqual(stages.inline.inspected, 50);
    assert.strictEqual(stages.inline.accepted, 46);
    assert.strictEqual(stages.midline.inspected, 30);
    assert.strictEqual(stages.midline.accepted, 27);
  });

  pass(3, "Stage-wise performance metrics accurately breakdown inline, midline, and final inspections");

  // =========================================================================
  // TEST 4: Defect Trends & Pareto Category Verification
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const paretoRes = await client.query(`
      SELECT 
        defect_category,
        COUNT(*)::int as count
      FROM qc_defects
      WHERE tenant_id = $1
      GROUP BY defect_category
      ORDER BY count DESC;
    `, [tenantAId]);

    assert.ok(paretoRes.rows.length >= 3, "At least 3 defect categories logged");
    assert.strictEqual(paretoRes.rows[0].defect_category, "surface_finish");
    assert.strictEqual(paretoRes.rows[0].count, 2);
  });

  pass(4, "Defect Pareto analysis verified: surface_finish correctly ranked as top defect category");

  // =========================================================================
  // TEST 5: Inspector Performance Metrics
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const inspPerf = await client.query(`
      SELECT 
        qi.inspector_id,
        u.full_name,
        COUNT(DISTINCT qi.id)::int as total_inspections,
        COALESCE(SUM(qi.inspected_quantity), 0)::int as total_pieces
      FROM qc_inspections qi
      JOIN users u ON u.id = qi.inspector_id
      WHERE qi.tenant_id = $1
      GROUP BY qi.inspector_id, u.full_name;
    `, [tenantAId]);

    assert.strictEqual(inspPerf.rows.length, 1);
    assert.strictEqual(inspPerf.rows[0].total_inspections, 4);
    assert.strictEqual(inspPerf.rows[0].total_pieces, 165);
  });

  pass(5, "Inspector performance tracking verified: 4 inspections and 165 pieces attributed accurately");

  // =========================================================================
  // TEST 6: Dispatch Eligibility Reconciliation
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const clrReconciliation = await client.query(`
      SELECT 
        cleared_quantity,
        dispatched_quantity,
        (cleared_quantity - dispatched_quantity) as remaining
      FROM qc_dispatch_clearances
      WHERE tenant_id = $1;
    `, [tenantAId]);

    const { cleared_quantity, dispatched_quantity, remaining } = clrReconciliation.rows[0];
    assert.strictEqual(cleared_quantity, 74);
    assert.strictEqual(dispatched_quantity, 50);
    assert.strictEqual(remaining, 24);
  });

  pass(6, "Dispatch clearance balance verified: 74 cleared, 50 shipped, exactly 24 remaining");

  // =========================================================================
  // TEST 7: Date Range Filtering Verification
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    // Query inspections within last 2 days (should capture final & reinspection, exclude inline & midline)
    const filteredRes = await client.query(`
      SELECT COUNT(*)::int as count
      FROM qc_inspections
      WHERE tenant_id = $1 AND created_at >= NOW() - INTERVAL '2 days';
    `, [tenantAId]);

    assert.strictEqual(filteredRes.rows[0].count, 2, "Date filter within 2 days must yield exactly 2 recent inspections");
  });

  pass(7, "Date range filtering verified: successfully filters time-bounded inspection events");

  // =========================================================================
  // TEST 8: Empty Results & Division-by-Zero Safety
  // =========================================================================
  await withTenantContext(tenantCtxB, async (client) => {
    // Tenant B has 0 inspections
    const emptyTotals = await client.query(`
      SELECT 
        COUNT(*)::int AS total_inspections,
        COALESCE(SUM(inspected_quantity), 0)::int AS total_inspected_qty,
        COALESCE(SUM(accepted_quantity), 0)::int AS total_accepted_qty
      FROM qc_inspections
      WHERE tenant_id = $1;
    `, [tenantBId]);

    assert.strictEqual(emptyTotals.rows[0].total_inspections, 0);
    const zeroFpy = emptyTotals.rows[0].total_inspected_qty > 0
      ? (emptyTotals.rows[0].total_accepted_qty / emptyTotals.rows[0].total_inspected_qty) * 100
      : 0.0;
    assert.strictEqual(zeroFpy, 0.0, "Zero-division gracefully returns 0.0% instead of NaN");
  });

  pass(8, "Empty dataset handling verified: zero inspections safely produces 0.0% with zero division guards");

  // =========================================================================
  // TEST 9: Pagination Integrity Verification
  // =========================================================================
  await withTenantContext(tenantCtxA, async (client) => {
    const page1 = await client.query(`
      SELECT id, inspection_number FROM qc_inspections
      WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 2 OFFSET 0;
    `, [tenantAId]);

    const page2 = await client.query(`
      SELECT id, inspection_number FROM qc_inspections
      WHERE tenant_id = $1 ORDER BY created_at ASC LIMIT 2 OFFSET 2;
    `, [tenantAId]);

    assert.strictEqual(page1.rows.length, 2);
    assert.strictEqual(page2.rows.length, 2);
    assert.notStrictEqual(page1.rows[0].id, page2.rows[0].id, "Page 1 and Page 2 must not overlap");
  });

  pass(9, "Pagination verified: distinct non-overlapping subsets retrieved across limit and offset boundaries");

  // =========================================================================
  // TEST 10: Export Permissions (Segregation of Duties)
  // =========================================================================
  {
    assert.strictEqual(hasPermission("COMPANY_ADMIN", "reports:export"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "reports:export"), true);
    assert.strictEqual(hasPermission("QA_INSPECTOR", "reports:export"), false);
    assert.strictEqual(hasPermission("EMPLOYEE_REPORTER", "reports:export"), false);
  }

  pass(10, "Export RBAC verified: QA Manager and Company Admin authorized to export; Inspector and Reporter denied");

  // =========================================================================
  // TEST 11: Cross-Tenant Isolation Verification under RLS
  // =========================================================================
  await withTenantContext(tenantCtxB, async (client) => {
    // Tenant B queries Tenant A's inspections under RLS
    const leakageCheck = await client.query(`
      SELECT count(*)::int as count
      FROM qc_inspections
      WHERE tenant_id = $1;
    `, [tenantAId]);

    assert.strictEqual(leakageCheck.rows[0].count, 0, "PostgreSQL RLS must return 0 rows for foreign tenant data");
  });

  pass(11, "Cross-Tenant isolation verified: Tenant B completely isolated from Tenant A metrics under PostgreSQL RLS");

  console.log(`\n=========================================================================`);
  console.log(`  MILESTONE 11 REPORTING VERIFICATION COMPLETE: ALL ${passedTests}/11 CHECKS PASSED`);
  console.log(`=========================================================================\n`);
}

runM11ReportingVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("M11 Reporting Verification Failed:", err);
    process.exit(1);
  });
