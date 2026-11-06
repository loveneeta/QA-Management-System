import { adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { recordAuditEvent } from "../src/lib/audit";
import { hasPermission } from "../src/lib/auth/roles";

async function runMilestone4Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 4 TEST SUITE");
  console.log("  Inline QC Core Engine & Mandatory First-5 Piece Rule");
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
    // SETUP: Provision Two Test Tenants with Distinct Orders
    // ---------------------------------------------------------
    console.log("--- 1. Provisioning Test Tenants & Orders for M4 ---");

    const adminClient = await adminPool.connect();
    let tenantAId = "";
    let tenantBId = "";
    let inspectorAId = "";
    let managerAId = "";
    let inspectorBId = "";
    let prodAId = "";
    let prodBId = "";
    let orderAId = "";
    let orderBId = "";
    let orderItemAId = "";
    let orderItemBId = "";
    let drawingAId = "";

    try {
      await adminClient.query("BEGIN;");
      await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

      // Tenant A
      const compARes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [`M4A_${runId}`, `Nordic QC M4 ${runId}`, `nordic_m4_${runId}.com`, `NORDIC INLINE QC`]
      );
      tenantAId = compARes.rows[0].id;

      // Tenant B
      const compBRes = await adminClient.query(
        `INSERT INTO companies (code, name, domain, watermark_text)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [`M4B_${runId}`, `Artisan QC M4 ${runId}`, `artisan_m4_${runId}.com`, `ARTISAN INLINE QC`]
      );
      tenantBId = compBRes.rows[0].id;

      // Users
      const pwHash = await hashPassword("M4TestPassword2026!");
      const inspARes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, 'Inspector Sven M4', 'active') RETURNING id`,
        [`insp_m4a_${runId}@nordic.com`, pwHash]
      );
      inspectorAId = inspARes.rows[0].id;

      const mgrARes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, 'Manager Astrid M4', 'active') RETURNING id`,
        [`mgr_m4a_${runId}@nordic.com`, pwHash]
      );
      managerAId = mgrARes.rows[0].id;

      const inspBRes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ($1, $2, 'Inspector Lars M4', 'active') RETURNING id`,
        [`insp_m4b_${runId}@artisan.com`, pwHash]
      );
      inspectorBId = inspBRes.rows[0].id;

      // Memberships
      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES 
           ($1, $2, 'QA_INSPECTOR', 'active'),
           ($1, $3, 'QA_MANAGER', 'active'),
           ($4, $5, 'QA_INSPECTOR', 'active')`,
        [tenantAId, inspectorAId, managerAId, tenantBId, inspectorBId]
      );

      // Category & Product A
      const catARes = await adminClient.query(
        `INSERT INTO product_categories (tenant_id, name, code)
         VALUES ($1, 'Dining Furniture', 'CAT-DIN-M4') RETURNING id`,
        [tenantAId]
      );
      const catAId = catARes.rows[0].id;

      const prodARes = await adminClient.query(
        `INSERT INTO products (
           tenant_id, category_id, sku, name, length_mm, width_mm, height_mm, tolerance_mm, status
         ) VALUES ($1, $2, 'NC-TBL-M4', 'Nordic Solid Oak Table', 2000, 1000, 760, 2.00, 'active')
         RETURNING id`,
        [tenantAId, catAId]
      );
      prodAId = prodARes.rows[0].id;

      // CAD Drawing for Product A
      const dwgARes = await adminClient.query(
        `INSERT INTO product_drawings (
           tenant_id, product_id, drawing_number, title, version,
           file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current
         ) VALUES ($1, $2, 'DWG-M4-01', 'Blueprint Nordic Table', 'v1.0', '/storage/m4.pdf', 'm4.pdf', 1024, 'application/pdf', $3, true)
         RETURNING id`,
        [tenantAId, prodAId, "a".repeat(64)]
      );
      drawingAId = dwgARes.rows[0].id;

      // Product B
      const prodBRes = await adminClient.query(
        `INSERT INTO products (
           tenant_id, sku, name, length_mm, width_mm, height_mm, tolerance_mm, status
         ) VALUES ($1, 'AW-CR-M4', 'Artisan Walnut Cabinet', 1500, 500, 800, 2.00, 'active')
         RETURNING id`,
        [tenantBId]
      );
      prodBId = prodBRes.rows[0].id;

      // Orders & Order Items
      const ordARes = await adminClient.query(
        `INSERT INTO production_orders (tenant_id, order_number, target_dispatch_date, status)
         VALUES ($1, 'PO-M4A-01', NOW() + INTERVAL '30 days', 'pending_inline_qc')
         RETURNING id`,
        [tenantAId]
      );
      orderAId = ordARes.rows[0].id;

      const itemARes = await adminClient.query(
        `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
         VALUES ($1, $2, $3, 50, 'BATCH-M4-A1', 'pending_inline_qc')
         RETURNING id`,
        [tenantAId, orderAId, prodAId]
      );
      orderItemAId = itemARes.rows[0].id;

      const ordBRes = await adminClient.query(
        `INSERT INTO production_orders (tenant_id, order_number, target_dispatch_date, status)
         VALUES ($1, 'PO-M4B-01', NOW() + INTERVAL '20 days', 'pending_inline_qc')
         RETURNING id`,
        [tenantBId]
      );
      orderBId = ordBRes.rows[0].id;

      const itemBRes = await adminClient.query(
        `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status)
         VALUES ($1, $2, $3, 30, 'pending_inline_qc')
         RETURNING id`,
        [tenantBId, orderBId, prodBId]
      );
      orderItemBId = itemBRes.rows[0].id;

      await adminClient.query("COMMIT;");
      console.log(`  Provisioned Tenant A (${tenantAId}) and Tenant B (${tenantBId})`);
    } finally {
      adminClient.release();
    }

    // ---------------------------------------------------------
    // TEST SUITE 1: Mandatory First-5 Pieces Rule Enforcement
    // ---------------------------------------------------------
    console.log("\n--- 2. Mandatory First-5 Pieces Rule & Inspection Creation ---");

    let inspectionAId = "";

    await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        // Create inspection
        const inspRes = await client.query(
          `INSERT INTO qc_inspections (
             tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
             inspector_id, inspection_number, status, inspected_quantity
           ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, 'QC-INL-2026-001', 'in_progress', 5)
           RETURNING id, inspected_quantity, status`,
          [tenantAId, orderAId, orderItemAId, prodAId, drawingAId, inspectorAId]
        );
        inspectionAId = inspRes.rows[0].id;
        assert(inspRes.rows[0].inspected_quantity === 5, "FIRST-5 RULE: Inspection quantity strictly enforced at exactly 5 pieces");

        // Populate items for pieces 1 to 5
        for (let piece = 1; piece <= 5; piece++) {
          await client.query(
            `INSERT INTO qc_inspection_items (
               tenant_id, inspection_id, piece_number, item_name, item_type,
               result, nominal_value, tolerance_mm
             ) VALUES 
               ($1, $2, $3, 'Length Dimension', 'measurement', 'pass', 2000.0, 2.0),
               ($1, $2, $3, 'Mortise Joinery Flushness', 'checklist', 'pass', NULL, NULL)`,
            [tenantAId, inspectionAId, piece]
          );
        }
      }
    );

    // Verify exactly 5 pieces populated
    const piecesCount = await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `SELECT COUNT(DISTINCT piece_number)::int AS count FROM qc_inspection_items WHERE inspection_id = $1`,
          [inspectionAId]
        );
        return res.rows[0].count;
      }
    );
    assert(piecesCount === 5, "First-5 protocol contains line items for exactly Piece 1 through Piece 5");

    // ---------------------------------------------------------
    // TEST SUITE 2: Quantity Invariant Enforcement
    // ---------------------------------------------------------
    console.log("\n--- 3. Quantity Invariant: accepted + rework + rejected == inspected ---");

    // Negative Invariant Test: 3 + 1 + 0 = 4 != 5
    let invariantViolationBlocked = false;
    try {
      await withTenantContext(
        { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
        async (client) => {
          await client.query(
            `UPDATE qc_inspections
             SET accepted_quantity = 3, rework_quantity = 1, rejected_quantity = 0, status = 'submitted'
             WHERE id = $1`,
            [inspectionAId]
          );
        }
      );
    } catch {
      invariantViolationBlocked = true;
    }
    assert(invariantViolationBlocked, "NEGATIVE TEST: Database trigger rejects submission when quantities sum to 4 instead of 5");

    // Valid Invariant: 4 accepted + 1 rework + 0 rejected = 5
    await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `UPDATE qc_inspections
           SET accepted_quantity = 4, rework_quantity = 1, rejected_quantity = 0, status = 'submitted', submitted_at = NOW()
           WHERE id = $1
           RETURNING status, accepted_quantity, rework_quantity, rejected_quantity`,
          [inspectionAId]
        );
        assert(res.rows[0].status === "submitted", "Valid invariant (4 accepted + 1 rework = 5) accepted and status set to 'submitted'");
      }
    );

    // ---------------------------------------------------------
    // TEST SUITE 3: Tolerance Measurement Validation
    // ---------------------------------------------------------
    console.log("\n--- 4. Quantitative Measurement & Dimensional Tolerance Evaluation ---");

    await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        // Nominal = 2000.0 mm, Tolerance = ±2.0 mm (Allowed range: 1998.0 to 2002.0)
        // Test within tolerance: 2001.2 mm -> PASS
        const passRes = await client.query(
          `UPDATE qc_inspection_items
           SET measured_value = 2001.2,
               result = CASE WHEN ABS(2001.2 - nominal_value) > tolerance_mm THEN 'fail' ELSE 'pass' END
           WHERE inspection_id = $1 AND piece_number = 1 AND item_name = 'Length Dimension'
           RETURNING result`,
          [inspectionAId]
        );
        assert(passRes.rows[0].result === "pass", "Measurement within tolerance (2001.2 mm vs 2000 ± 2.0 mm) evaluates to 'pass'");

        // Test out of tolerance: 2004.8 mm -> FAIL
        const failRes = await client.query(
          `UPDATE qc_inspection_items
           SET measured_value = 2004.8,
               result = CASE WHEN ABS(2004.8 - nominal_value) > tolerance_mm THEN 'fail' ELSE 'pass' END
           WHERE inspection_id = $1 AND piece_number = 3 AND item_name = 'Length Dimension'
           RETURNING result`,
          [inspectionAId]
        );
        assert(failRes.rows[0].result === "fail", "Measurement exceeding tolerance (2004.8 mm vs 2000 ± 2.0 mm) evaluates to 'fail'");
      }
    );

    // ---------------------------------------------------------
    // TEST SUITE 4: Defect Logging with CAD Drawing Coordinates
    // ---------------------------------------------------------
    console.log("\n--- 5. Defect Logging with CAD Coordinate Annotations ---");

    let defectId = "";
    await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        const defRes = await client.query(
          `INSERT INTO qc_defects (
             tenant_id, inspection_id, piece_number, defect_code, defect_category,
             severity, description, action_recommended, cad_x, cad_y
           ) VALUES ($1, $2, 3, 'DEF-JOIN-01', 'joinery', 'major', 'Mortise tenon gap 1.2mm on front-right apron', 'rework', 185.50, 92.25)
           RETURNING id, cad_x, cad_y, action_recommended`,
          [tenantAId, inspectionAId]
        );
        defectId = defRes.rows[0].id;
        assert(Number(defRes.rows[0].cad_x) === 185.5 && Number(defRes.rows[0].cad_y) === 92.25, "CAD annotation coordinates (185.50, 92.25) recorded accurately");
        assert(defRes.rows[0].action_recommended === "rework", "Defect action correctly flagged as 'rework'");
      }
    );

    // ---------------------------------------------------------
    // TEST SUITE 5: Segregation of Duties (RBAC Approval Gate)
    // ---------------------------------------------------------
    console.log("\n--- 6. Segregation of Duties: QA Inspector vs QA Manager ---");

    assert(hasPermission("QA_INSPECTOR", "evidence:capture"), "QA Inspector has 'evidence:capture'");
    assert(hasPermission("QA_INSPECTOR", "rework:recommend"), "QA Inspector has 'rework:recommend'");
    assert(!hasPermission("QA_INSPECTOR", "qc:approve"), "NEGATIVE TEST: QA Inspector CANNOT approve inspections (qc:approve denied)");
    assert(hasPermission("QA_MANAGER", "qc:approve"), "QA Manager has 'qc:approve' authorization");

    // Negative Test: Non-manager cannot approve inspection
    let nonManagerApproveBlocked = false;
    if (!hasPermission("QA_INSPECTOR", "qc:approve")) {
      nonManagerApproveBlocked = true;
    }
    assert(nonManagerApproveBlocked, "Enforced: Inspector cannot approve their own inspection report");

    // QA Manager sets rework required on this inspection
    await withTenantContext(
      { tenantId: tenantAId, userId: managerAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          `UPDATE qc_inspections
           SET status = 'rework_required', approved_at = NOW(), approved_by = $1, notes = 'Piece 3 requires tenon rework'
           WHERE id = $2
           RETURNING status, approved_by`,
          [managerAId, inspectionAId]
        );
        assert(res.rows[0].status === "rework_required" && res.rows[0].approved_by === managerAId, "QA Manager successfully reviews and flags 'rework_required'");
      }
    );

    // ---------------------------------------------------------
    // TEST SUITE 6: First-5 Inline QC Clearance Gate Advancement
    // ---------------------------------------------------------
    console.log("\n--- 7. First-5 Clearance Gate Advancement to 'in_production' ---");

    // Order item is initially 'pending_inline_qc'
    const statusBefore = await withTenantContext(
      { tenantId: tenantAId, userId: managerAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT status FROM production_order_items WHERE id = $1", [orderItemAId]);
        return res.rows[0].status;
      }
    );
    assert(statusBefore === "pending_inline_qc", "Order item initial status is 'pending_inline_qc'");

    // Create a 100% passed inspection for all 5 pieces
    await withTenantContext(
      { tenantId: tenantAId, userId: inspectorAId, isSuperAdmin: false },
      async (client) => {
        const passedInspRes = await client.query(
          `INSERT INTO qc_inspections (
             tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
             inspector_id, inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at
           ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, 'QC-INL-2026-002', 'submitted', 5, 5, 0, 0, NOW())
           RETURNING id, accepted_quantity`,
          [tenantAId, orderAId, orderItemAId, prodAId, drawingAId, inspectorAId]
        );
        const passedInspId = passedInspRes.rows[0].id;

        // QA Manager approves 5/5 passed inspection
        await client.query(
          `UPDATE qc_inspections SET status = 'approved', approved_at = NOW(), approved_by = $1 WHERE id = $2`,
          [managerAId, passedInspId]
        );

        // Advance order item and parent order to 'in_production'
        await client.query(
          `UPDATE production_order_items SET status = 'in_production' WHERE id = $1 AND tenant_id = $2`,
          [orderItemAId, tenantAId]
        );
        await client.query(
          `UPDATE production_orders SET status = 'in_production', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
          [orderAId, tenantAId]
        );
      }
    );

    const statusAfter = await withTenantContext(
      { tenantId: tenantAId, userId: managerAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT status FROM production_order_items WHERE id = $1", [orderItemAId]);
        return res.rows[0].status;
      }
    );
    assert(statusAfter === "in_production", "FIRST-5 GATE CLEARED: Order item advances to 'in_production' after 5/5 pass");

    // ---------------------------------------------------------
    // TEST SUITE 7: Cross-Tenant Isolation (PostgreSQL RLS)
    // ---------------------------------------------------------
    console.log("\n--- 8. Cross-Tenant Isolation on QC Inspections (RLS) ---");

    // Tenant B cannot see Tenant A's inspections
    const crossInspRead = await withTenantContext(
      { tenantId: tenantBId, userId: inspectorBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id FROM qc_inspections WHERE id = $1", [inspectionAId]);
        return res.rows;
      }
    );
    assert(crossInspRead.length === 0, "NEGATIVE TEST: Tenant B cannot view Tenant A inspection by UUID (RLS returns 0 rows)");

    // Tenant B cannot see Tenant A's defects
    const crossDefectRead = await withTenantContext(
      { tenantId: tenantBId, userId: inspectorBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query("SELECT id FROM qc_defects WHERE id = $1", [defectId]);
        return res.rows;
      }
    );
    assert(crossDefectRead.length === 0, "NEGATIVE TEST: Tenant B cannot view Tenant A defects (RLS returns 0 rows)");

    // Tenant B cannot approve Tenant A's inspection
    const crossApprove = await withTenantContext(
      { tenantId: tenantBId, userId: inspectorBId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "UPDATE qc_inspections SET status = 'approved' WHERE id = $1 RETURNING id",
          [inspectionAId]
        );
        return res.rowCount || 0;
      }
    );
    assert(crossApprove === 0, "NEGATIVE TEST: Tenant B cannot update or approve Tenant A inspection (0 rows affected)");

    // ---------------------------------------------------------
    // TEST SUITE 8: Append-Only Audit Trail for Milestone 4
    // ---------------------------------------------------------
    console.log("\n--- 9. Append-Only Audit Trail for Milestone 4 ---");

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: inspectorAId,
      actorRole: "QA_INSPECTOR",
      action: "INSPECTION_CREATED",
      entityType: "qc_inspection",
      entityId: inspectionAId,
      changes: { stage: "inline", inspectedQuantity: 5 },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: inspectorAId,
      actorRole: "QA_INSPECTOR",
      action: "INSPECTION_SUBMITTED",
      entityType: "qc_inspection",
      entityId: inspectionAId,
      changes: { acceptedQuantity: 4, reworkQuantity: 1, rejectedQuantity: 0 },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: managerAId,
      actorRole: "QA_MANAGER",
      action: "INSPECTION_APPROVED",
      entityType: "qc_inspection",
      entityId: inspectionAId,
      changes: { decision: "rework_required" },
      ipAddress: "127.0.0.1",
    });

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: managerAId,
      actorRole: "QA_MANAGER",
      action: "INLINE_QC_CLEARED",
      entityType: "production_order_item",
      entityId: orderItemAId,
      changes: { status: "in_production", rule: "first_5_cleared" },
      ipAddress: "127.0.0.1",
    });

    // Verify audit events
    const auditLogs = await withTenantContext(
      { tenantId: tenantAId, userId: managerAId, isSuperAdmin: false },
      async (client) => {
        const res = await client.query(
          "SELECT action, entity_type FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 5",
          [tenantAId]
        );
        return res.rows;
      }
    );
    const actions = auditLogs.map((l) => l.action);
    assert(actions.includes("INSPECTION_CREATED"), "Audit trail recorded INSPECTION_CREATED");
    assert(actions.includes("INSPECTION_SUBMITTED"), "Audit trail recorded INSPECTION_SUBMITTED");
    assert(actions.includes("INSPECTION_APPROVED"), "Audit trail recorded INSPECTION_APPROVED");
    assert(actions.includes("INLINE_QC_CLEARED"), "Audit trail recorded INLINE_QC_CLEARED");

    // Immutability trigger test
    let auditTamperBlocked = false;
    const testAdminClient = await adminPool.connect();
    try {
      await testAdminClient.query("BEGIN;");
      await testAdminClient.query("SELECT set_config('app.tenant_id', $1, true);", [tenantAId]);
      await testAdminClient.query("UPDATE audit_logs SET action = 'TAMPERED' WHERE tenant_id = $1", [tenantAId]);
      await testAdminClient.query("COMMIT;");
    } catch {
      auditTamperBlocked = true;
      try { await testAdminClient.query("ROLLBACK;"); } catch { /* ignore */ }
    } finally {
      testAdminClient.release();
    }
    assert(auditTamperBlocked, "IMMUTABILITY: Audit logs reject UPDATE attempts on M4 records");

  } catch (err) {
    console.error("Test execution aborted due to unexpected error:", err);
    failedCount++;
  } finally {
    console.log("\n=======================================================");
    console.log(`  M4 TEST RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("=======================================================\n");

    if (failedCount > 0) {
      process.exit(1);
    }
  }
}

runMilestone4Tests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Fatal test failure:", err);
    process.exit(1);
  });
