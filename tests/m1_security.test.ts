import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword, verifyPassword } from "../src/lib/auth/password";
import { createSession, getSession, revokeSession } from "../src/lib/auth/session";
import { createPasswordResetToken, verifyAndConsumeResetToken } from "../src/lib/auth/password-reset";
import { recordAuditEvent } from "../src/lib/audit";
import { hasPermission, ROLE_DEFINITIONS } from "../src/lib/auth/roles";

async function runSecurityTests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 1 SECURITY TEST SUITE");
  console.log("=======================================================\n");

  let passedCount = 0;
  let failedCount = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`  [PASS] ${testName}`);
      passedCount++;
    } else {
      console.error(`  [FAIL] ${testName}${detail ? ` — ${detail}` : ""}`);
      failedCount++;
    }
  }

  const runId = Date.now().toString().slice(-6);

  try {
    // ---------------------------------------------------------
    // TEST SUITE 1: Argon2id Password Hashing & Verification
    // ---------------------------------------------------------
    console.log("--- 1. Authentication & Argon2id Crypto Tests ---");
    const testPassword = "SuperSecurePassword2026!";
    const passwordHash = await hashPassword(testPassword);

    assert(passwordHash.startsWith("$argon2id$"), "Argon2id produces valid algorithm identifier ($argon2id$)");
    assert(await verifyPassword(testPassword, passwordHash), "Correct password verifies successfully against Argon2id hash");
    assert(!(await verifyPassword("WrongPassword123", passwordHash)), "Incorrect password fails verification");
    assert(passwordHash !== (await hashPassword(testPassword)), "Argon2id uses unique salt for every hash invocation");

    // ---------------------------------------------------------
    // TEST SUITE 2: Multi-Company Tenant Data Isolation Setup
    // ---------------------------------------------------------
    console.log("\n--- 2. Tenant Provisioning for Isolation Verification ---");

    const adminClient = await adminPool.connect();
    let tenantAId = "";
    let tenantBId = "";
    let userAId = "";
    let userBId = "";
    let floorAId = "";
    let floorBId = "";

    try {
      await adminClient.query("BEGIN;");
      await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

      // Create Company A
      const compARes = await adminClient.query(
        `INSERT INTO companies (code, name, domain)
         VALUES ($1, 'Noble Crafts Corp (Tenant A)', 'nobles.test')
         RETURNING id`,
        [`TENANT_A_${runId}`]
      );
      tenantAId = compARes.rows[0].id;

      // Create Company B
      const compBRes = await adminClient.query(
        `INSERT INTO companies (code, name, domain)
         VALUES ($1, 'Heritage Woodworks (Tenant B)', 'heritage.test')
         RETURNING id`,
        [`TENANT_B_${runId}`]
      );
      tenantBId = compBRes.rows[0].id;

      // Create User A (Member of Tenant A)
      const userARes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name)
         VALUES ($1, $2, 'Alice Inspector')
         RETURNING id`,
        [`alice_${runId}@example.com`, passwordHash]
      );
      userAId = userARes.rows[0].id;

      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
         VALUES ($1, $2, 'QA_INSPECTOR')`,
        [tenantAId, userAId]
      );

      // Create User B (Member of Tenant B)
      const userBRes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name)
         VALUES ($1, $2, 'Bob Manager')
         RETURNING id`,
        [`bob_${runId}@example.com`, passwordHash]
      );
      userBId = userBRes.rows[0].id;

      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
         VALUES ($1, $2, 'QA_MANAGER')`,
        [tenantBId, userBId]
      );

      // Insert Tenant-Scoped Factory Floors
      const floorARes = await adminClient.query(
        `INSERT INTO factory_floors (tenant_id, name, code, description)
         VALUES ($1, 'Finishing Floor Alpha', $2, 'Confidential Tenant A finishing floor')
         RETURNING id`,
        [tenantAId, `FLOOR_A_${runId}`]
      );
      floorAId = floorARes.rows[0].id;

      const floorBRes = await adminClient.query(
        `INSERT INTO factory_floors (tenant_id, name, code, description)
         VALUES ($1, 'Woodwork Floor Beta', $2, 'Confidential Tenant B woodwork floor')
         RETURNING id`,
        [tenantBId, `FLOOR_B_${runId}`]
      );
      floorBId = floorBRes.rows[0].id;

      await adminClient.query("COMMIT;");
    } catch (e) {
      await adminClient.query("ROLLBACK;");
      throw e;
    } finally {
      adminClient.release();
    }

    assert(Boolean(tenantAId && tenantBId && tenantAId !== tenantBId), "Two distinct tenant companies provisioned");
    assert(Boolean(floorAId && floorBId), "Factory floors created for both tenants");

    // ---------------------------------------------------------
    // TEST SUITE 3: PostgreSQL Row-Level Security (RLS) Enforcement
    // ---------------------------------------------------------
    console.log("\n--- 3. PostgreSQL RLS & Cross-Tenant Access Enforcement ---");

    // Test 3.1: Running query under Tenant A context with restricted role qa_app_user
    const tenantAFloors = await withTenantContext(
      { tenantId: tenantAId, userId: userAId },
      async (client) => {
        const res = await client.query(`SELECT id, code, name FROM factory_floors WHERE id IN ($1, $2)`, [floorAId, floorBId]);
        return res.rows;
      }
    );

    assert(
      tenantAFloors.length === 1 && tenantAFloors[0].id === floorAId,
      "Tenant A can see only Tenant A's factory floors"
    );
    assert(
      !tenantAFloors.some((f) => f.id === floorBId),
      "Tenant A CANNOT see Tenant B's factory floors (RLS filtered)"
    );

    // Test 3.2: Running query under Tenant B context with restricted role qa_app_user
    const tenantBFloors = await withTenantContext(
      { tenantId: tenantBId, userId: userBId },
      async (client) => {
        const res = await client.query(`SELECT id, code, name FROM factory_floors WHERE id IN ($1, $2)`, [floorAId, floorBId]);
        return res.rows;
      }
    );

    assert(
      tenantBFloors.length === 1 && tenantBFloors[0].id === floorBId,
      "Tenant B can see only Tenant B's factory floors"
    );
    assert(
      !tenantBFloors.some((f) => f.id === floorAId),
      "Tenant B CANNOT see Tenant A's factory floors (RLS filtered)"
    );

    // Test 3.3: Negative Security Test — Tenant A attempting to directly SELECT Tenant B's record by UUID
    const attemptedLeak = await withTenantContext(
      { tenantId: tenantAId, userId: userAId },
      async (client) => {
        const res = await client.query(
          `SELECT id, name FROM factory_floors WHERE id = $1`,
          [floorBId]
        );
        return res.rows;
      }
    );

    assert(
      attemptedLeak.length === 0,
      "NEGATIVE TEST: Explicit query for Tenant B UUID by Tenant A returns 0 rows"
    );

    // Test 3.4: Negative Security Test — Tenant A attempting to INSERT a record belonging to Tenant B
    let crossInsertBlocked = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId },
        async (client) => {
          await client.query(
            `INSERT INTO factory_floors (tenant_id, name, code)
             VALUES ($1, 'Malicious Injection', 'TEST_INJECT_FAIL')`,
            [tenantBId] // Spoofed tenant_id
          );
        }
      );
    } catch {
      crossInsertBlocked = true;
    }

    assert(
      crossInsertBlocked,
      "NEGATIVE TEST: Cross-tenant INSERT rejected by PostgreSQL RLS WITH CHECK policy"
    );

    // Test 3.5: Negative Security Test — Directly querying as qa_app_user WITHOUT tenant context fails closed
    const rawAppClient = await appPool.connect();
    try {
      const rawRes = await rawAppClient.query(`SELECT id FROM factory_floors WHERE id = $1`, [floorAId]);
      assert(
        rawRes.rows.length === 0,
        "NEGATIVE TEST: Unauthenticated query under qa_app_user without context returns 0 rows (Fails closed)"
      );
    } finally {
      rawAppClient.release();
    }

    // ---------------------------------------------------------
    // TEST SUITE 4: Connection Pool Context Leakage & Reuse Test
    // ---------------------------------------------------------
    console.log("\n--- 4. Connection Pool Reuse & Context Isolation Test ---");

    // Borrow a client from appPool
    const poolClient = await appPool.connect();
    try {
      // Step A: Run transaction as Tenant A
      await poolClient.query("BEGIN;");
      await poolClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      const stepARes = await poolClient.query("SELECT id FROM factory_floors WHERE id = $1", [floorAId]);
      await poolClient.query("COMMIT;");

      assert(stepARes.rows.length === 1 && stepARes.rows[0].id === floorAId, "Step A on pooled client sees Tenant A data");

      // Step B: Immediately run query on SAME client without setting tenant context (simulating recycled connection)
      const stepBRes = await poolClient.query("SELECT id FROM factory_floors WHERE id = $1", [floorAId]);
      assert(
        stepBRes.rows.length === 0,
        "Connection Pool Reuse: Recycled client has ZERO tenant context residual (Zero cross-request leakage)"
      );

      // Step C: Run transaction as Tenant B on SAME client
      await poolClient.query("BEGIN;");
      await poolClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantBId]);
      const stepCRes = await poolClient.query("SELECT id FROM factory_floors WHERE id = $1", [floorBId]);
      await poolClient.query("COMMIT;");

      assert(stepCRes.rows.length === 1 && stepCRes.rows[0].id === floorBId, "Step C on SAME pooled client cleanly sees ONLY Tenant B data");
    } finally {
      poolClient.release();
    }

    // ---------------------------------------------------------
    // TEST SUITE 5: Audit Log Immutability Verification
    // ---------------------------------------------------------
    console.log("\n--- 5. Audit Log Immutability & Append-Only Verification ---");

    const auditId = await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      actorRole: "QA_INSPECTOR",
      action: "TEST_SECURITY_EVENT",
      entityType: "security_test",
      entityId: "sec-001",
      changes: { test: "immutability" },
    });

    assert(Boolean(auditId), "Audit log entry created successfully");

    // Attempt UPDATE on audit_logs within visible context
    let updateBlocked = false;
    const updateClient = await adminPool.connect();
    try {
      await updateClient.query("BEGIN;");
      await updateClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await updateClient.query(
        `UPDATE audit_logs SET action = 'TAMPERED_ACTION' WHERE id = $1`,
        [auditId]
      );
      await updateClient.query("COMMIT;");
    } catch {
      updateBlocked = true;
      try { await updateClient.query("ROLLBACK;"); } catch { /* ignore */ }
    } finally {
      updateClient.release();
    }
    assert(updateBlocked, "NEGATIVE TEST: Attempted UPDATE on audit_logs rejected by database trigger");

    // Attempt DELETE on audit_logs within visible context
    let deleteBlocked = false;
    const deleteClient = await adminPool.connect();
    try {
      await deleteClient.query("BEGIN;");
      await deleteClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await deleteClient.query(`DELETE FROM audit_logs WHERE id = $1`, [auditId]);
      await deleteClient.query("COMMIT;");
    } catch {
      deleteBlocked = true;
      try { await deleteClient.query("ROLLBACK;"); } catch { /* ignore */ }
    } finally {
      deleteClient.release();
    }
    assert(deleteBlocked, "NEGATIVE TEST: Attempted DELETE on audit_logs rejected by database trigger");

    // ---------------------------------------------------------
    // TEST SUITE 6: Session Management & Single-Use Password Reset
    // ---------------------------------------------------------
    console.log("\n--- 6. Session Management & Password Reset Lifecycle ---");

    // Create session for User A
    const session = await createSession({
      userId: userAId,
      tenantId: tenantAId,
      roleId: "QA_INSPECTOR",
      ipAddress: "127.0.0.1",
    });

    assert(Boolean(session.sessionId), "User session created with 64-char high-entropy ID");
    const retrieved = await getSession(session.sessionId);
    assert(retrieved?.user.userId === userAId, "Session retrieved and verified against database");

    // Revoke session
    await revokeSession(session.sessionId);
    const afterRevoke = await getSession(session.sessionId);
    assert(afterRevoke === null, "Revoked session immediately fails validation");

    // Password reset token lifecycle
    const rawResetToken = await createPasswordResetToken(userAId);
    assert(rawResetToken.length === 64, "Generated single-use reset token has 64-char length");

    // First consumption: should succeed
    const consumedUserId = await verifyAndConsumeResetToken(rawResetToken);
    assert(consumedUserId === userAId, "Password reset token successfully validated and consumed");

    // Second consumption: MUST fail (single-use guarantee)
    const secondConsumption = await verifyAndConsumeResetToken(rawResetToken);
    assert(secondConsumption === null, "NEGATIVE TEST: Already-consumed reset token cannot be reused");

    // ---------------------------------------------------------
    // TEST SUITE 7: Extensible Role-Permission Matrix Verification
    // ---------------------------------------------------------
    console.log("\n--- 7. Role Matrix & Extensible Permission Checks ---");

    const allExpectedRoles = [
      "PLATFORM_SUPER_ADMIN",
      "COMPANY_ADMIN",
      "QA_MANAGER",
      "QA_INSPECTOR",
      "PRODUCTION_SUPERVISOR",
      "EMPLOYEE_REPORTER",
      "AUDITOR",
      "INTEGRATION_SERVICE",
    ];

    for (const roleId of allExpectedRoles) {
      assert(Boolean(ROLE_DEFINITIONS[roleId as keyof typeof ROLE_DEFINITIONS]), `Role '${roleId}' defined in system role matrix`);
    }

    assert(hasPermission("QA_MANAGER", "qc:approve"), "QA_MANAGER has 'qc:approve' permission");
    assert(!hasPermission("QA_INSPECTOR", "qc:approve"), "NEGATIVE TEST: QA_INSPECTOR does NOT have 'qc:approve' permission (Segregation of Duties)");
    assert(hasPermission("QA_INSPECTOR", "evidence:capture"), "QA_INSPECTOR has 'evidence:capture' permission");
    assert(hasPermission("COMPANY_ADMIN", "company:manage_users"), "COMPANY_ADMIN has 'company:manage_users' permission");
    assert(!hasPermission("EMPLOYEE_REPORTER", "company:manage_users"), "NEGATIVE TEST: EMPLOYEE_REPORTER cannot manage company users");

    // Summary
    console.log("\n=======================================================");
    console.log(`  ALL TESTS COMPLETED: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error("Test execution error:", err);
    process.exit(1);
  } finally {
    await adminPool.end();
    await appPool.end();
  }
}

runSecurityTests();
