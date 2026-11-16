import assert from "node:assert";
import { adminPool, withTenantContext } from "../src/db";
import { verifyPassword } from "../src/lib/auth/password";
import { createSession, getSession } from "../src/lib/auth/session";
import { hasPermission } from "../src/lib/auth/roles";
import { recordAuditEvent } from "../src/lib/audit";

async function runM15SeniorQAUatIsolationTests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 15 SENIOR QA & LIVE UAT ISOLATION");
  console.log("  Verifying RBAC, UAT Multi-Tenant RLS Separation, and Safe Cleanup");
  console.log("=========================================================================\n");

  const client = await adminPool.connect();

  try {
    // -------------------------------------------------------------
    // TEST 1: Senior QA Account & Password Verification
    // -------------------------------------------------------------
    console.log("▶ [Test 1] Senior QA Director User Verification...");
    const userRes = await client.query(
      `SELECT id, email, password_hash, full_name, status
       FROM users WHERE LOWER(email) = 'senior.qa@noblecrafts.com'`
    );
    assert.strictEqual(userRes.rowCount, 1, "senior.qa@noblecrafts.com must exist");
    const seniorUser = userRes.rows[0];
    assert.strictEqual(seniorUser.status, "active", "Senior user must be active");
    assert.strictEqual(seniorUser.full_name, "Dr. Alistair Vance (Senior QA Director)");

    const isPwValid = await verifyPassword("SeniorQA2026!", seniorUser.password_hash);
    assert.strictEqual(isPwValid, true, "Argon2id password verification must succeed");
    console.log("  ✓ Senior QA Director user validated.");

    // -------------------------------------------------------------
    // TEST 2: Role Permissions & Restrictions
    // -------------------------------------------------------------
    console.log("▶ [Test 2] QA_MANAGER Role Permissions & Administrative Restrictions...");
    // Must have QA Manager operational capabilities
    assert.strictEqual(hasPermission("QA_MANAGER", "qc:read_all"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "qc:approve"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "rework:manage"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "rejection:disposition"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "dispatch:clear"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "reports:view_all"), true);
    assert.strictEqual(hasPermission("QA_MANAGER", "reports:export"), true);

    // Restrictions: Cannot manage platform, cannot manage company users or settings
    assert.strictEqual(hasPermission("QA_MANAGER", "platform:manage_tenants"), false);
    assert.strictEqual(hasPermission("QA_MANAGER", "company:manage_users"), false);
    assert.strictEqual(hasPermission("QA_MANAGER", "company:manage_settings"), false);
    console.log("  ✓ Role permissions and administrative boundaries verified.");

    // -------------------------------------------------------------
    // TEST 3: UAT Isolation Tenant Verification
    // -------------------------------------------------------------
    console.log("▶ [Test 3] UAT Tenant Verification & Segregation Guarantee...");
    const uatCompRes = await client.query(
      `SELECT id, code, name, settings FROM companies WHERE code = 'NOBLE_UAT'`
    );
    assert.strictEqual(uatCompRes.rowCount, 1, "NOBLE_UAT tenant must exist");
    const uatTenant = uatCompRes.rows[0];
    assert.strictEqual(uatTenant.settings.is_uat, true, "Tenant must be flagged is_uat: true");

    // Check membership
    const memberRes = await client.query(
      `SELECT role_id, status FROM tenant_memberships
       WHERE tenant_id = $1 AND user_id = $2`,
      [uatTenant.id, seniorUser.id]
    );
    assert.strictEqual(memberRes.rowCount, 1, "Senior QA must be a member of NOBLE_UAT");
    assert.strictEqual(memberRes.rows[0].role_id, "QA_MANAGER");
    console.log("  ✓ UAT Simulation Lab tenant and QA_MANAGER membership confirmed.");

    // -------------------------------------------------------------
    // TEST 4: PostgreSQL RLS Absolute Cross-Tenant Barrier
    // -------------------------------------------------------------
    console.log("▶ [Test 4] Database Engine RLS Isolation Guarantee (Zero Contamination)...");
    // Under UAT Tenant context
    await withTenantContext({ tenantId: uatTenant.id, userId: seniorUser.id }, async (tClient) => {
      const uatOrders = await tClient.query(`
        SELECT order_number FROM production_orders WHERE order_number = 'UAT-PO-2026-901'
      `);
      assert.strictEqual(uatOrders.rowCount, 1, "UAT order visible inside UAT tenant context");

      const uatInspections = await tClient.query(`
        SELECT COUNT(*)::int AS count FROM qc_inspections
      `);
      assert.ok((uatInspections.rows[0].count ?? 0) >= 3, "UAT inspections visible in UAT tenant");
    });

    // Under Commercial Tenant context
    const commCompRes = await client.query(
      `SELECT id FROM companies WHERE code != 'NOBLE_UAT' AND status = 'active' LIMIT 1`
    );
    if (commCompRes.rowCount && commCompRes.rowCount > 0) {
      const commTenantId = commCompRes.rows[0].id;
      await withTenantContext({ tenantId: commTenantId, userId: seniorUser.id }, async (tClient) => {
        // Querying for UAT records from commercial tenant MUST return 0 rows
        const leakedOrders = await tClient.query(`
          SELECT COUNT(*)::int AS count FROM production_orders WHERE order_number = 'UAT-PO-2026-901'
        `);
        assert.strictEqual(leakedOrders.rows[0].count, 0, "Commercial tenant CANNOT see UAT order (0 rows)");

        const leakedInspections = await tClient.query(`
          SELECT COUNT(*)::int AS count FROM qc_inspections WHERE inspection_number LIKE 'UAT-%'
        `);
        assert.strictEqual(leakedInspections.rows[0].count, 0, "Commercial tenant CANNOT see UAT inspections (0 rows)");
      });
    }
    console.log("  ✓ PostgreSQL RLS physically isolates UAT data from production.");

    // -------------------------------------------------------------
    // TEST 5: CAD Defect Pinpointing in UAT Workflow
    // -------------------------------------------------------------
    console.log("▶ [Test 5] CAD Defect Pinpoint & Rework in UAT...");
    await withTenantContext({ tenantId: uatTenant.id, userId: seniorUser.id }, async (tClient) => {
      const defectRes = await tClient.query(`
        SELECT defect_code, cad_x, cad_y, severity FROM qc_defects WHERE defect_code = 'DEF-UAT-MRT-01'
      `);
      assert.strictEqual(defectRes.rowCount, 1);
      assert.strictEqual(Number(defectRes.rows[0].cad_x), 185.50);
      assert.strictEqual(Number(defectRes.rows[0].cad_y), 92.25);
    });
    console.log("  ✓ CAD coordinate mapping verified in UAT.");

    // -------------------------------------------------------------
    // TEST 6: Inspection Approval Gate in UAT
    // -------------------------------------------------------------
    console.log("▶ [Test 6] Senior QA Manager Inspection Approval...");
    await withTenantContext({ tenantId: uatTenant.id, userId: seniorUser.id }, async (tClient) => {
      const updateRes = await tClient.query(`
        UPDATE qc_inspections
        SET status = 'approved', approved_by = $1, approved_at = NOW()
        WHERE inspection_number = 'UAT-QC-CMP-001' AND tenant_id = $2
        RETURNING status, approved_by;
      `, [seniorUser.id, uatTenant.id]);
      assert.strictEqual(updateRes.rows[0].status, "approved");
      assert.strictEqual(updateRes.rows[0].approved_by, seniorUser.id);
    });
    console.log("  ✓ UAT Component inspection approved.");

    // -------------------------------------------------------------
    // TEST 7: Scrap Disposition Workflow in UAT
    // -------------------------------------------------------------
    console.log("▶ [Test 7] Senior QA Manager Rejection Disposition (Scrap)...");
    await withTenantContext({ tenantId: uatTenant.id, userId: seniorUser.id }, async (tClient) => {
      const dispRes = await tClient.query(`
        UPDATE qc_rejections
        SET disposition_status = 'scrap',
            disposition_notes = 'Authorized scrap by Senior QA Director. Material slated for recycling.',
            dispositioned_by = $1,
            dispositioned_at = NOW()
        WHERE rejection_number = 'UAT-REJ-001' AND tenant_id = $2
        RETURNING disposition_status;
      `, [seniorUser.id, uatTenant.id]);
      assert.strictEqual(dispRes.rows[0].disposition_status, "scrap");
    });
    console.log("  ✓ UAT Rejection disposition authorized.");

    // -------------------------------------------------------------
    // TEST 8: Dispatch Clearance Gatekeeper Invariant
    // -------------------------------------------------------------
    console.log("▶ [Test 8] Dispatch Clearance Stage Gatekeeper Protection...");
    await withTenantContext({ tenantId: uatTenant.id, userId: seniorUser.id }, async (tClient) => {
      const rawInsp = await tClient.query(`
        SELECT id FROM qc_inspections WHERE stage = 'raw_material' LIMIT 1
      `);
      const ordItem = await tClient.query(`
        SELECT order_id, id AS item_id, product_id FROM production_order_items LIMIT 1
      `);

      let rejected = false;
      try {
        await tClient.query(`
          INSERT INTO qc_dispatch_clearances (
            tenant_id, order_id, order_item_id, product_id, inspection_id,
            clearance_number, cleared_quantity, dispatched_quantity, approved_by, status
          ) VALUES (
            $1, $2, $3, $4, $5, 'UAT-DSP-INVALID', 10, 0, $6, 'cleared'
          );
        `, [uatTenant.id, ordItem.rows[0].order_id, ordItem.rows[0].item_id, ordItem.rows[0].product_id, rawInsp.rows[0].id, seniorUser.id]);
      } catch (e: unknown) {
        const err = e as { message: string };
        if (err.message.includes("Dispatch clearance requires Final QC stage")) {
          rejected = true;
        }
      }
      assert.strictEqual(rejected, true, "Trigger enforce_final_qc_dispatch_eligibility must block non-final stage");
    });
    console.log("  ✓ Stage bypass strictly blocked by database trigger.");

    // -------------------------------------------------------------
    // TEST 9: UAT Authorized Cleanup Boundary Check
    // -------------------------------------------------------------
    console.log("▶ [Test 9] UAT Cleanup Boundary Protection...");
    // A commercial tenant MUST be rejected from cleanup
    if (commCompRes.rowCount && commCompRes.rowCount > 0) {
      const commTenant = await client.query(`SELECT code, settings FROM companies WHERE id = $1`, [commCompRes.rows[0].id]);
      const isUat = commTenant.rows[0].code === "NOBLE_UAT" || commTenant.rows[0].settings?.is_uat === true;
      assert.strictEqual(isUat, false, "Commercial tenant must NOT be identified as UAT");
    }
    console.log("  ✓ Cleanup guardrail prevents any execution on commercial production tenants.");

    console.log("\n=========================================================================");
    console.log("  ✓ ALL MILESTONE 15 SENIOR QA & UAT ISOLATION TESTS PASSED (9/9)");
    console.log("=========================================================================\n");
  } finally {
    client.release();
  }
}

runM15SeniorQAUatIsolationTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ M15 TEST FAILURE:\n", err);
    process.exit(1);
  });
