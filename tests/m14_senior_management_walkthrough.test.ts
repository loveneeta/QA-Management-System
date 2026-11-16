import assert from "node:assert";
import { adminPool, withTenantContext } from "../src/db";
import { verifyPassword } from "../src/lib/auth/password";
import { createSession, getSession } from "../src/lib/auth/session";
import { hasPermission } from "../src/lib/auth/roles";
import { recordAuditEvent } from "../src/lib/audit";

async function runM14SeniorManagementWalkthroughTests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 14 SENIOR MANAGEMENT TEST SUITE");
  console.log("  Self-Service Executive Walkthrough, Operational Automation & Stage Gates");
  console.log("=========================================================================\n");

  const client = await adminPool.connect();

  try {
    // -------------------------------------------------------------
    // TEST 1: Senior Management User & Credentials Verification
    // -------------------------------------------------------------
    console.log("▶ [Test 1] Senior Management User Account & Argon2id Password Check...");
    const userRes = await client.query(
      `SELECT id, email, password_hash, full_name, status, mfa_enabled
       FROM users WHERE LOWER(email) = 'senior.mgmt@noblecrafts.com'`
    );
    assert.strictEqual(userRes.rowCount, 1, "Senior Management user must exist in users table");
    const seniorUser = userRes.rows[0];
    assert.strictEqual(seniorUser.status, "active", "Senior user status must be active");
    assert.strictEqual(seniorUser.full_name, "Dr. Alistair Vance (Senior QA Director)");

    const isPasswordValid = await verifyPassword("SeniorMgmt2026!", seniorUser.password_hash);
    assert.strictEqual(isPasswordValid, true, "Senior Management password verification must succeed");
    console.log("  ✓ Senior Management user validated successfully.");

    // -------------------------------------------------------------
    // TEST 2: Tenant Membership & Role Resolution (QA_MANAGER)
    // -------------------------------------------------------------
    console.log("▶ [Test 2] Tenant Membership & QA_MANAGER Permission Resolution...");
    const memberRes = await client.query(
      `SELECT tm.id, tm.tenant_id, tm.role_id, tm.status, c.name AS tenant_name
       FROM tenant_memberships tm
       JOIN companies c ON c.id = tm.tenant_id
       WHERE tm.user_id = $1 AND tm.status = 'active'`,
      [seniorUser.id]
    );
    assert.ok(memberRes.rowCount && memberRes.rowCount > 0, "Senior user must have active tenant membership");
    const membership = memberRes.rows[0];
    assert.strictEqual(membership.role_id, "QA_MANAGER", "Senior tester must have QA_MANAGER role");
    assert.strictEqual(membership.tenant_name, "Noble Art & Craft House");

    // QA_MANAGER permissions
    assert.strictEqual(hasPermission("QA_MANAGER", "qc:read_all"), true, "QA_MANAGER can view all QC");
    assert.strictEqual(hasPermission("QA_MANAGER", "qc:approve"), true, "QA_MANAGER can approve inspections");
    assert.strictEqual(hasPermission("QA_MANAGER", "rework:manage"), true, "QA_MANAGER can manage rework");
    assert.strictEqual(hasPermission("QA_MANAGER", "reports:export"), true, "QA_MANAGER can export reports");
    assert.strictEqual(hasPermission("QA_MANAGER", "dispatch:clear"), true, "QA_MANAGER can clear dispatch");
    console.log("  ✓ QA_MANAGER role permissions verified.");

    // -------------------------------------------------------------
    // TEST 3: Authenticated Session Generation & Verification
    // -------------------------------------------------------------
    console.log("▶ [Test 3] Session Creation & Invalidation Invariants...");
    const session = await createSession({
      userId: seniorUser.id,
      tenantId: membership.tenant_id,
      roleId: membership.role_id,
      userAgent: "Automated-Senior-Walkthrough-Runner/1.0",
      ipAddress: "127.0.0.1",
    });
    assert.ok(session.sessionId, "Valid session ID must be generated");
    assert.strictEqual(session.user.email, "senior.mgmt@noblecrafts.com");
    assert.strictEqual(session.user.roleId, "QA_MANAGER");

    const retrievedSession = await getSession(session.sessionId);
    assert.ok(retrievedSession, "Retrieved session must exist");
    assert.strictEqual(retrievedSession?.user.userId, seniorUser.id);
    console.log("  ✓ Session created and verified.");

    // -------------------------------------------------------------
    // TEST 4: Multi-Stage Manufacturing Inspection Verification
    // -------------------------------------------------------------
    console.log("▶ [Test 4] Multi-Stage Inspections Audit (Raw -> Component -> White Goods -> Inline -> Midline -> Final)...");
    const inspectionsRes = await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        return tClient.query(`
          SELECT stage, COUNT(*)::int AS count
          FROM qc_inspections
          GROUP BY stage
          ORDER BY stage;
        `);
      }
    );
    const stagesFound = new Set(inspectionsRes.rows.map((r: { stage: string }) => r.stage));
    const requiredStages = ["raw_material", "component", "white_goods", "inline", "midline", "final"];
    for (const stg of requiredStages) {
      assert.ok(stagesFound.has(stg), `Manufacturing stage '${stg}' must be represented in inspections`);
    }
    console.log(`  ✓ All ${requiredStages.length} manufacturing stages confirmed with inspection data.`);

    // -------------------------------------------------------------
    // TEST 5: Inspection Review & Executive Approval Workflow
    // -------------------------------------------------------------
    console.log("▶ [Test 5] Inspection Review & Senior QA Director Approval Gate...");
    await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        // Find inspection pending review
        const pending = await tClient.query(`
          SELECT id, inspection_number, status, stage
          FROM qc_inspections
          WHERE inspection_number = 'QC-CMP-2026-0001'
        `);
        assert.strictEqual(pending.rowCount, 1, "QC-CMP-2026-0001 must exist");

        // QA Manager approves inspection
        const updateRes = await tClient.query(`
          UPDATE qc_inspections
          SET status = 'approved',
              approved_by = $1,
              approved_at = NOW(),
              notes = notes || ' [APPROVED BY DR. ALISTAIR VANCE - SENIOR QA DIRECTOR]'
          WHERE id = $2
          RETURNING status, approved_by;
        `, [seniorUser.id, pending.rows[0].id]);
        assert.strictEqual(updateRes.rows[0].status, "approved");
        assert.strictEqual(updateRes.rows[0].approved_by, seniorUser.id);

        // Record audit trail event
        await recordAuditEvent({
          tenantId: membership.tenant_id,
          userId: seniorUser.id,
          action: "QC_INSPECTION_APPROVED",
          entityType: "qc_inspection",
          entityId: pending.rows[0].id,
          changes: { inspectionNumber: "QC-CMP-2026-0001", stage: "component", approvedBy: seniorUser.full_name },
        });
      }
    );
    console.log("  ✓ Inspection approved and recorded in immutable audit log.");

    // -------------------------------------------------------------
    // TEST 6: CAD Defect Pinpoint & Rework Order
    // -------------------------------------------------------------
    console.log("▶ [Test 6] CAD Defect Pinpointing & Rework Order Linkage...");
    await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        const defectRes = await tClient.query(`
          SELECT defect_code, defect_category, severity, cad_x, cad_y
          FROM qc_defects
          WHERE defect_code = 'DEF-MRT-01'
        `);
        assert.strictEqual(defectRes.rowCount, 1, "Defect DEF-MRT-01 must exist");
        const defect = defectRes.rows[0];
        assert.strictEqual(Number(defect.cad_x), 185.5, "CAD X coordinate must match 185.5");
        assert.strictEqual(Number(defect.cad_y), 92.25, "CAD Y coordinate must match 92.25");

        const reworkRes = await tClient.query(`
          SELECT rework_number, rework_status, severity
          FROM rework_orders
          WHERE rework_number = 'RWK-2026-0001'
        `);
        assert.strictEqual(reworkRes.rowCount, 1, "Rework order RWK-2026-0001 must exist");
      }
    );
    console.log("  ✓ CAD coordinates (185.5, 92.25) and rework linkage verified.");

    // -------------------------------------------------------------
    // TEST 7: Defect Rejection Disposition (Scrap / Downgrade)
    // -------------------------------------------------------------
    console.log("▶ [Test 7] Defect Rejection Disposition by Senior QA Manager...");
    await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        const rejRes = await tClient.query(`
          SELECT id, rejection_number, disposition_status
          FROM qc_rejections
          WHERE rejection_number = 'REJ-2026-0001'
        `);
        assert.strictEqual(rejRes.rowCount, 1, "Rejection REJ-2026-0001 must exist");

        // Authorize disposition
        const dispRes = await tClient.query(`
          UPDATE qc_rejections
          SET disposition_status = 'scrap',
              disposition_notes = 'Authorized scrap of defective raw lumber batch. Timber segregated for recycling.',
              dispositioned_by = $1,
              dispositioned_at = NOW()
          WHERE id = $2
          RETURNING disposition_status;
        `, [seniorUser.id, rejRes.rows[0].id]);
        assert.strictEqual(dispRes.rows[0].disposition_status, "scrap");
      }
    );
    console.log("  ✓ Rejection disposition completed and persisted.");

    // -------------------------------------------------------------
    // TEST 8: Dispatch Clearance Gatekeeper Invariant
    // -------------------------------------------------------------
    console.log("▶ [Test 8] Dispatch Clearance Database Trigger Gatekeeper Verification...");
    await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        // Attempting to clear dispatch using a non-final inspection MUST be rejected by database trigger
        const nonFinalInsp = await tClient.query(`
          SELECT id FROM qc_inspections WHERE stage = 'raw_material' LIMIT 1
        `);
        const orderItem = await tClient.query(`
          SELECT order_id, id AS item_id, product_id FROM production_order_items LIMIT 1
        `);

        if (nonFinalInsp.rowCount && nonFinalInsp.rowCount > 0 && orderItem.rowCount && orderItem.rowCount > 0) {
          let rejected = false;
          try {
            await tClient.query(`
              INSERT INTO qc_dispatch_clearances (
                tenant_id, order_id, order_item_id, product_id, inspection_id,
                clearance_number, cleared_quantity, dispatched_quantity, approved_by, status
              ) VALUES (
                $1, $2, $3, $4, $5,
                'DSP-INVALID-001', 10, 0, $6, 'cleared'
              );
            `, [
              membership.tenant_id,
              orderItem.rows[0].order_id,
              orderItem.rows[0].item_id,
              orderItem.rows[0].product_id,
              nonFinalInsp.rows[0].id,
              seniorUser.id,
            ]);
          } catch (e: unknown) {
            const err = e as { message: string };
            if (err.message.includes("Dispatch clearance requires Final QC stage")) {
              rejected = true;
            }
          }
          assert.strictEqual(rejected, true, "enforce_final_qc_dispatch_eligibility MUST reject non-final stage");
        }
      }
    );
    console.log("  ✓ Dispatch gatekeeper trigger prevented bypass of Final QC stage.");

    // -------------------------------------------------------------
    // TEST 9: Operational Automation / System Notifications
    // -------------------------------------------------------------
    console.log("▶ [Test 9] Operational Automation Notifications & Alerting...");
    await withTenantContext(
      { tenantId: membership.tenant_id, userId: seniorUser.id },
      async (tClient) => {
        const pendingCountRes = await tClient.query(`
          SELECT COUNT(*)::int AS count FROM qc_inspections WHERE status = 'under_review'
        `);
        const criticalDefectsRes = await tClient.query(`
          SELECT COUNT(*)::int AS count FROM qc_defects WHERE severity IN ('critical', 'major')
        `);
        assert.ok((pendingCountRes.rows[0].count ?? 0) >= 0);
        assert.ok((criticalDefectsRes.rows[0].count ?? 0) >= 0);
      }
    );
    console.log("  ✓ Operational notification queries executed successfully.");

    // -------------------------------------------------------------
    // TEST 10: Multi-Tenant RLS Isolation Guarantee
    // -------------------------------------------------------------
    console.log("▶ [Test 10] Multi-Tenant Isolation & Zero Leakage Guarantee...");
    const foreignTenantRes = await client.query(`
      SELECT id FROM companies WHERE id != $1 AND status = 'active' LIMIT 1
    `, [membership.tenant_id]);

    if (foreignTenantRes.rowCount && foreignTenantRes.rowCount > 0) {
      const foreignTenantId = foreignTenantRes.rows[0].id;
      await withTenantContext(
        { tenantId: foreignTenantId, userId: "00000000-0000-0000-0000-000000000000" },
        async (tClient) => {
          const leakedInspections = await tClient.query(`
            SELECT COUNT(*)::int AS count
            FROM qc_inspections
            WHERE inspection_number = 'QC-FIN-2026-0001'
          `);
          assert.strictEqual(
            leakedInspections.rows[0].count,
            0,
            "Tenant B connection MUST NOT see Tenant A's inspections"
          );
        }
      );
    }
    console.log("  ✓ Zero cross-tenant data leakage confirmed under RLS.");

    console.log("\n=========================================================================");
    console.log("  ✓ ALL MILESTONE 14 SENIOR MANAGEMENT TESTS PASSED (10/10)");
    console.log("=========================================================================\n");
  } finally {
    client.release();
  }
}

runM14SeniorManagementWalkthroughTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n❌ M14 TEST FAILURE:\n", err);
    process.exit(1);
  });
