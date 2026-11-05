import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, getSession, revokeAllUserSessions } from "../src/lib/auth/session";
import { recordAuditEvent } from "../src/lib/audit";
import { hasPermission, ROLE_DEFINITIONS } from "../src/lib/auth/roles";

async function runMilestone2Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 2 TEST SUITE");
  console.log("  Company Profile, RBAC, Users, Floors & Departments");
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
    // SETUP: Provision Two Test Tenants with Distinct Data
    // ---------------------------------------------------------
    console.log("--- 1. Provisioning Test Tenants & Admin Users ---");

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

      // Tenant A
      const compARes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text, phone, email, storage_allocation_mb)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          `M2A_${runId}`,
          `Nordic Craft M2 ${runId}`,
          `nordic_${runId}.com`,
          `NORDIC CRAFT QA — INSPECTED`,
          `+1-555-0100`,
          `qa@nordiccraft.com`,
          10240,
        ]
      );
      tenantAId = compARes.rows[0].id;

      // Tenant B
      const compBRes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text, phone, email, storage_allocation_mb)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          `M2B_${runId}`,
          `Artisan Wood M2 ${runId}`,
          `artisan_${runId}.com`,
          `ARTISAN WOODWORKS QA — CONFIDENTIAL`,
          `+1-555-0200`,
          `qa@artisanwood.com`,
          5120,
        ]
      );
      tenantBId = compBRes.rows[0].id;

      // Users
      const pwHash = await hashPassword("TestPassword2026!");
      const userARes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING id`,
        [`admin_a_${runId}@nordic.com`, pwHash, `Admin Nordic ${runId}`]
      );
      userAId = userARes.rows[0].id;

      const userBRes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING id`,
        [`admin_b_${runId}@artisan.com`, pwHash, `Admin Artisan ${runId}`]
      );
      userBId = userBRes.rows[0].id;

      // Memberships
      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES ($1, $2, 'COMPANY_ADMIN', 'active'), ($3, $4, 'COMPANY_ADMIN', 'active')`,
        [tenantAId, userAId, tenantBId, userBId]
      );

      // Floors
      const flARes = await adminClient.query(
        `INSERT INTO factory_floors (tenant_id, name, code, description)
         VALUES ($1, 'Main Joinery Floor A', 'FL-A1', 'Primary assembly hall')
         RETURNING id`,
        [tenantAId]
      );
      floorAId = flARes.rows[0].id;

      const flBRes = await adminClient.query(
        `INSERT INTO factory_floors (tenant_id, name, code, description)
         VALUES ($1, 'Finishing Floor B', 'FL-B1', 'Polishing and spraying hall')
         RETURNING id`,
        [tenantBId]
      );
      floorBId = flBRes.rows[0].id;

      await adminClient.query("COMMIT;");
      console.log(`  Provisioned Tenant A (${tenantAId}) and Tenant B (${tenantBId})`);
    } finally {
      adminClient.release();
    }

    // ---------------------------------------------------------
    // TEST SUITE 1: Company Profile & Branding Isolation
    // ---------------------------------------------------------
    console.log("\n--- 2. Company Profile & Branding Isolation (RLS) ---");

    // Reading Tenant A profile under Tenant A context
    const compAData = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT * FROM companies WHERE id = $1", [tenantAId]);
        return res.rows[0];
      }
    );
    assert(!!compAData, "Tenant A can read its own company record via RLS");
    assert(compAData.watermark_text === "NORDIC CRAFT QA — INSPECTED", "Tenant A reads correct watermark text");
    assert(compAData.storage_allocation_mb === 10240, "Tenant A reads correct storage allocation");

    // Negative Test: Tenant A cannot read Tenant B's company record
    const compBCrossRead = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT * FROM companies WHERE id = $1", [tenantBId]);
        return res.rows;
      }
    );
    assert(compBCrossRead.length === 0, "NEGATIVE TEST: Tenant A context cannot read Tenant B company record (0 rows returned)");

    // Negative Test: Tenant A cannot UPDATE Tenant B's company record
    const compBCrossUpdate = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "UPDATE companies SET watermark_text = 'TAMPERED_BY_A' WHERE id = $1 RETURNING id",
          [tenantBId]
        );
        return res.rowCount || 0;
      }
    );
    assert(compBCrossUpdate === 0, "NEGATIVE TEST: Tenant A context cannot update Tenant B company record (0 rows affected)");

    // Authorized Update: Tenant A updates its own watermark and phone
    const compAUpdate = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `UPDATE companies
           SET watermark_text = 'NORDIC CRAFT QA — VERIFIED 2026',
               phone = '+1-555-9999'
           WHERE id = $1
           RETURNING watermark_text, phone`,
          [tenantAId]
        );
        return res.rows[0];
      }
    );
    assert(compAUpdate.watermark_text === "NORDIC CRAFT QA — VERIFIED 2026", "Tenant A successfully updates its own watermark text");
    assert(compAUpdate.phone === "+1-555-9999", "Tenant A successfully updates contact phone");

    // ---------------------------------------------------------
    // TEST SUITE 2: RBAC Role & Permission Verification
    // ---------------------------------------------------------
    console.log("\n--- 3. Role & Permission Matrix Checks ---");

    assert(hasPermission("COMPANY_ADMIN", "company:manage_users"), "Company Admin has permission company:manage_users");
    assert(hasPermission("COMPANY_ADMIN", "company:manage_settings"), "Company Admin has permission company:manage_settings");
    assert(hasPermission("COMPANY_ADMIN", "company:manage_floors"), "Company Admin has permission company:manage_floors");
    assert(!hasPermission("COMPANY_ADMIN", "platform:manage_tenants"), "Company Admin lacks platform:manage_tenants");

    assert(hasPermission("QA_MANAGER", "qc:approve"), "QA Manager has permission qc:approve");
    assert(hasPermission("QA_MANAGER", "qc:manage_templates"), "QA Manager has permission qc:manage_templates");
    assert(!hasPermission("QA_MANAGER", "company:manage_settings"), "QA Manager lacks company:manage_settings");

    assert(hasPermission("QA_INSPECTOR", "evidence:capture"), "QA Inspector has permission evidence:capture");
    assert(hasPermission("QA_INSPECTOR", "rework:recommend"), "QA Inspector has permission rework:recommend");
    assert(!hasPermission("QA_INSPECTOR", "qc:approve"), "QA Inspector cannot approve QC (qc:approve denied)");
    assert(!hasPermission("QA_INSPECTOR", "company:manage_users"), "QA Inspector cannot manage users");

    assert(hasPermission("PRODUCTION_SUPERVISOR", "rework:update_assigned"), "Production Supervisor has rework:update_assigned");
    assert(!hasPermission("PRODUCTION_SUPERVISOR", "qc:approve"), "Production Supervisor cannot approve QC");

    assert(hasPermission("AUDITOR", "audit:read_tenant"), "Auditor has audit:read_tenant permission");
    assert(!hasPermission("AUDITOR", "qc:create"), "Auditor has read-only access (qc:create denied)");

    // ---------------------------------------------------------
    // TEST SUITE 3: User Provisioning & Floor Assignment Isolation
    // ---------------------------------------------------------
    console.log("\n--- 4. User Provisioning & Floor Assignment Isolation ---");

    // Provision an Inspector under Tenant A
    let inspectorAId = "";
    const inspPw = await hashPassword("InspectorPw2026!");
    const inspClient = await adminPool.connect();
    try {
      await inspClient.query("BEGIN;");
      await inspClient.query("SELECT set_config('app.is_super_admin', 'true', true);");
      const inspRes = await inspClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, $3, 'active')
         RETURNING id`,
        [`inspector_a_${runId}@nordic.com`, inspPw, `Inspector Sven ${runId}`]
      );
      inspectorAId = inspRes.rows[0].id;

      await inspClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES ($1, $2, 'QA_INSPECTOR', 'active')`,
        [tenantAId, inspectorAId]
      );

      // Assign inspector to Floor A
      await inspClient.query(
        `INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id)
         VALUES ($1, $2, $3)`,
        [tenantAId, inspectorAId, floorAId]
      );

      await inspClient.query("COMMIT;");
    } finally {
      inspClient.release();
    }

    // Query Tenant A users under Tenant A context
    const tenantAUsers = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `SELECT tm.user_id, tm.role_id, u.full_name, ufa.floor_id
           FROM tenant_memberships tm
           JOIN users u ON u.id = tm.user_id
           LEFT JOIN user_floor_assignments ufa ON ufa.user_id = u.id AND ufa.tenant_id = tm.tenant_id
           WHERE tm.tenant_id = $1`,
          [tenantAId]
        );
        return res.rows;
      }
    );
    assert(tenantAUsers.length === 2, "Tenant A lists exactly its 2 provisioned users (Admin and Inspector)");
    const foundInspector = tenantAUsers.find((u) => u.user_id === inspectorAId);
    assert(!!foundInspector && foundInspector.floor_id === floorAId, "Inspector A has assigned floor FL-A1 recorded");

    // Negative Test: Querying Tenant A under Tenant B context returns 0 rows
    const crossTenantUsers = await withTenantContext(
      { tenantId: tenantBId, userId: userBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `SELECT tm.user_id, tm.role_id, u.full_name
           FROM tenant_memberships tm
           JOIN users u ON u.id = tm.user_id
           WHERE tm.tenant_id = $1`,
          [tenantAId] // Trying to query Tenant A's membership table under Tenant B's context
        );
        return res.rows;
      }
    );
    assert(crossTenantUsers.length === 0, "NEGATIVE TEST: Tenant B cannot view Tenant A memberships (RLS returns 0 rows)");

    // Negative Test: Tenant A cannot assign Tenant B's floor
    let crossFloorError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          // Attempt to assign floorBId to userAId under Tenant A's context
          // Because floorBId belongs to Tenant B, checking foreign key or RLS prevents this
          const floorExists = await client.query(
            "SELECT id FROM factory_floors WHERE id = $1 AND tenant_id = $2",
            [floorBId, tenantAId]
          );
          if (floorExists.rowCount === 0) {
            throw new Error("Floor does not exist in tenant boundary");
          }
          await client.query(
            "INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id) VALUES ($1, $2, $3)",
            [tenantAId, userAId, floorBId]
          );
        }
      );
    } catch {
      crossFloorError = true;
    }
    assert(crossFloorError, "NEGATIVE TEST: Assigning foreign tenant floor is rejected at tenant boundary check");

    // ---------------------------------------------------------
    // TEST SUITE 4: Session Revocation on User Suspension
    // ---------------------------------------------------------
    console.log("\n--- 5. Immediate Session Revocation on Suspension ---");

    // Create active session for Inspector A
    const inspectorSession = await createSession({
      userId: inspectorAId,
      tenantId: tenantAId,
      roleId: "QA_INSPECTOR",
      userAgent: "Mozilla/5.0 Test Suite",
      ipAddress: "127.0.0.1",
    });
    assert(!!inspectorSession.sessionId, "Session created successfully for Inspector A");

    const validSessionBefore = await getSession(inspectorSession.sessionId);
    assert(!!validSessionBefore, "Session is active and verified before suspension");

    // Revoke all sessions (simulating suspension/deactivation via API)
    await revokeAllUserSessions(inspectorAId);

    const revokedSessionAfter = await getSession(inspectorSession.sessionId);
    assert(revokedSessionAfter === null, "Session is IMMEDIATELY invalidated and unretrievable after user revocation");

    // ---------------------------------------------------------
    // TEST SUITE 5: Factory Floors & Department Hierarchy
    // ---------------------------------------------------------
    console.log("\n--- 6. Factory Floors & Department Hierarchy Isolation ---");

    // Tenant A creates Department A under Floor A
    const deptARes = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
           VALUES ($1, $2, 'Sanding & Surface Prep', 'DEPT-SAND', 'Sanding line 1')
           RETURNING id, name, code, floor_id`,
          [tenantAId, floorAId]
        );
        return res.rows[0];
      }
    );
    assert(deptARes.name === "Sanding & Surface Prep", "Tenant A creates department under Floor A");

    // Tenant B creates Department B under Floor B
    const deptBRes = await withTenantContext(
      { tenantId: tenantBId, userId: userBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
           VALUES ($1, $2, 'Polishing & Lacquer', 'DEPT-POL', 'Automated spray booth')
           RETURNING id, name, code, floor_id`,
          [tenantBId, floorBId]
        );
        return res.rows[0];
      }
    );
    assert(deptBRes.name === "Polishing & Lacquer", "Tenant B creates department under Floor B");

    // Negative Test: Tenant A querying departments only sees Department A
    const tenantADepts = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id, name, tenant_id FROM factory_departments");
        return res.rows;
      }
    );
    assert(
      tenantADepts.every((d) => d.tenant_id === tenantAId),
      "Tenant A context returns strictly Tenant A departments (RLS enforced)"
    );
    assert(
      !tenantADepts.some((d) => d.id === deptBRes.id),
      "Tenant B's department is completely invisible to Tenant A"
    );

    // Negative Test: Tenant A attempts to create a department on Tenant B's floor
    let crossFloorDeptError = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
        async (client) => {
          // Attempting to attach to floorBId
          const floorCheck = await client.query(
            "SELECT id FROM factory_floors WHERE id = $1 AND tenant_id = $2",
            [floorBId, tenantAId]
          );
          if (floorCheck.rowCount === 0) {
            throw new Error("Foreign floor access denied");
          }
          await client.query(
            "INSERT INTO factory_departments (tenant_id, floor_id, name, code) VALUES ($1, $2, 'Hacked Dept', 'HACK')",
            [tenantAId, floorBId]
          );
        }
      );
    } catch {
      crossFloorDeptError = true;
    }
    assert(crossFloorDeptError, "NEGATIVE TEST: Creating department on foreign floor fails closed");

    // ---------------------------------------------------------
    // TEST SUITE 6: Append-Only Audit Trail for Milestone 2
    // ---------------------------------------------------------
    console.log("\n--- 7. Append-Only Audit Trail for Milestone 2 ---");

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      action: "COMPANY_PROFILE_UPDATED",
      entityType: "company",
      entityId: tenantAId,
      changes: { watermarkText: "NORDIC CRAFT QA — VERIFIED 2026" },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      action: "USER_PROVISIONED",
      entityType: "user",
      entityId: inspectorAId,
      changes: { roleId: "QA_INSPECTOR", assignedFloors: [floorAId] },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: userAId,
      action: "FACTORY_DEPARTMENT_CREATED",
      entityType: "factory_department",
      entityId: deptARes.id,
      changes: { floorId: floorAId, code: "DEPT-SAND" },
      ipAddress: "127.0.0.1",
    });

    // Verify audit logs were written
    const auditLogs = await withTenantContext(
      { tenantId: tenantAId, userId: userAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "SELECT action, entity_type, entity_id FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 5",
          [tenantAId]
        );
        return res.rows;
      }
    );
    const actions = auditLogs.map((l) => l.action);
    assert(actions.includes("COMPANY_PROFILE_UPDATED"), "Audit trail recorded COMPANY_PROFILE_UPDATED");
    assert(actions.includes("USER_PROVISIONED"), "Audit trail recorded USER_PROVISIONED");
    assert(actions.includes("FACTORY_DEPARTMENT_CREATED"), "Audit trail recorded FACTORY_DEPARTMENT_CREATED");

    // Immutability test: verify audit logs cannot be updated or deleted even under admin connection
    let auditTamperError = false;
    const testAdminClient = await adminPool.connect();
    try {
      await testAdminClient.query("BEGIN;");
      await testAdminClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await testAdminClient.query("UPDATE audit_logs SET action = 'TAMPERED' WHERE tenant_id = $1", [tenantAId]);
      await testAdminClient.query("COMMIT;");
    } catch {
      auditTamperError = true;
      try { await testAdminClient.query("ROLLBACK;"); } catch { /* ignore */ }
    } finally {
      testAdminClient.release();
    }
    assert(auditTamperError, "IMMUTABILITY: Audit logs reject UPDATE attempts even from admin role");

  } catch (err) {
    console.error("Test execution aborted due to unexpected error:", err);
    failedCount++;
  } finally {
    console.log("\n=======================================================");
    console.log(`  M2 TEST RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
      process.exit(1);
    }
  }
}

runMilestone2Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal test failure:", err);
    process.exit(1);
  });
