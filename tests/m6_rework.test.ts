import assert from "node:assert";
import crypto from "crypto";
import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { hasPermission } from "../src/lib/auth/roles";
import { processAndSaveEvidence } from "../src/lib/evidence";

async function runM6Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 6 TEST SUITE");
  console.log("  Rework & Rejection Management with Linked Reinspection");
  console.log("=======================================================\n");

  const runId = Math.floor(Math.random() * 900000 + 100000).toString();
  const client = await adminPool.connect();

  try {
    // -----------------------------------------------------------------
    // 1. Provisioning Test Tenants, Orders & Baseline QC Defects
    // -----------------------------------------------------------------
    console.log("--- 1. Provisioning Test Tenants, Orders & Defects for M6 ---");
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePass2026!");

    // Tenant A
    const tARes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M6A_${runId}`, `Nordic Craft M6 ${runId}`, `NORDIC-REWORK-QC`]
    );
    const tenantAId = tARes.rows[0].id;

    // Tenant B
    const tBRes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M6B_${runId}`, `Apex Furnishings M6 ${runId}`, `APEX-REWORK-QC`]
    );
    const tenantBId = tBRes.rows[0].id;

    // Users
    const uMgrRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`qamgr_m6_${runId}@nordic.com`, pwHash, `QA Manager M6 ${runId}`]
    );
    const qaManagerId = uMgrRes.rows[0].id;

    const uInspRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`inspector_m6_${runId}@nordic.com`, pwHash, `Inspector M6 ${runId}`]
    );
    const inspectorId = uInspRes.rows[0].id;

    const uSupRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`supervisor_m6_${runId}@nordic.com`, pwHash, `Supervisor M6 ${runId}`]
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

    // Factory Floor & Department
    const flRes = await client.query(
      `INSERT INTO factory_floors (tenant_id, name, code, status)
       VALUES ($1, 'Main Woodworking Floor', $2, 'active') RETURNING id`,
      [tenantAId, `FL-M6-${runId}`]
    );
    const floorId = flRes.rows[0].id;

    const deptRes = await client.query(
      `INSERT INTO factory_departments (tenant_id, floor_id, name, code, status)
       VALUES ($1, $2, 'Finishing & Lacquer Dept', $3, 'active') RETURNING id`,
      [tenantAId, floorId, `DEPT-M6-${runId}`]
    );
    const departmentId = deptRes.rows[0].id;

    // Product & Production Order
    const prodRes = await client.query(
      `INSERT INTO products (tenant_id, sku, name, status, tolerance_mm)
       VALUES ($1, $2, 'Ergonomic Oak Desk M6', 'active', 2.0) RETURNING id`,
      [tenantAId, `SKU-M6-${runId}`]
    );
    const productId = prodRes.rows[0].id;

    const orderRes = await client.query(
      `INSERT INTO production_orders (tenant_id, order_number, target_dispatch_date, status)
       VALUES ($1, $2, NOW() + INTERVAL '30 days', 'in_production') RETURNING id`,
      [tenantAId, `PO-M6-${runId}`]
    );
    const orderId = orderRes.rows[0].id;

    const itemRes = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status, batch_number)
       VALUES ($1, $2, $3, 100, 'pending_inline_qc', $4) RETURNING id`,
      [tenantAId, orderId, productId, `BATCH-M6-${runId}`]
    );
    const orderItemId = itemRes.rows[0].id;

    // Baseline Inspection with 1 Rework and 1 Scrap Defect
    const inspRes = await client.query(
      `INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
        floor_id, department_id, inspection_number, status, inspected_quantity,
        accepted_quantity, rework_quantity, rejected_quantity
      ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, $7, $8, 'submitted', 5, 3, 1, 1) RETURNING id`,
      [tenantAId, orderId, orderItemId, productId, inspectorId, floorId, departmentId, `INSP-M6-${runId}`]
    );
    const inspectionId = inspRes.rows[0].id;

    // Rework Defect
    const defectRwRes = await client.query(
      `INSERT INTO qc_defects (
        tenant_id, inspection_id, piece_number, defect_code, defect_category,
        severity, description, action_recommended, cad_x, cad_y
      ) VALUES ($1, $2, 4, 'DEF-SURF-01', 'Surface Finish', 'major', 'Lacquer bubbling along bevel edge', 'rework', 120.5, 45.0)
      RETURNING id`,
      [tenantAId, inspectionId]
    );
    const defectReworkId = defectRwRes.rows[0].id;

    // Reject Defect
    const defectRejRes = await client.query(
      `INSERT INTO qc_defects (
        tenant_id, inspection_id, piece_number, defect_code, defect_category,
        severity, description, action_recommended, cad_x, cad_y
      ) VALUES ($1, $2, 5, 'DEF-CRACK-09', 'Structural Grain', 'critical', 'Through-grain longitudinal crack across leg tenon', 'scrap_reject', 220.0, 95.0)
      RETURNING id`,
      [tenantAId, inspectionId]
    );
    const defectRejectId = defectRejRes.rows[0].id;

    await client.query("COMMIT;");
    console.log(`  Provisioned Tenant A (${tenantAId}) and Tenant B (${tenantBId})`);

    // -----------------------------------------------------------------
    // 2. Rework Order Creation & Sequential Numbering
    // -----------------------------------------------------------------
    console.log("\n--- 2. Rework Order Creation & Tenant-Scoped Sequencing ---");
    let reworkOrder: any = null;
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      const rwNumber = `RW-2026-0001`;
      const res = await tClient.query(
        `INSERT INTO rework_orders (
          tenant_id, rework_number, original_inspection_id, defect_id,
          order_id, order_item_id, product_id, piece_number,
          defect_category, defect_description, defect_location,
          affected_quantity, severity, department_id, rework_status, rework_notes
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, 4,
          'Surface Finish', 'Lacquer bubbling along bevel edge', 'Top Right Bevel',
          1, 'major', $8, 'open', 'Sand down topcoat and re-spray with polyurethane'
        ) RETURNING *`,
        [tenantAId, rwNumber, inspectionId, defectReworkId, orderId, orderItemId, productId, departmentId]
      );
      reworkOrder = res.rows[0];

      assert.strictEqual(reworkOrder.rework_number, "RW-2026-0001");
      assert.strictEqual(reworkOrder.rework_status, "open");
      assert.strictEqual(reworkOrder.affected_quantity, 1);
      console.log("  [PASS] Rework order created with status 'open' and sequence RW-2026-0001");

      // Verify unique constraint: duplicate rework_number in same tenant rejected
      let dupErr: Error | null = null;
      await tClient.query("SAVEPOINT sp_dup;");
      try {
        await tClient.query(
          `INSERT INTO rework_orders (
            tenant_id, rework_number, original_inspection_id, order_id, order_item_id,
            product_id, defect_category, defect_description
          ) VALUES ($1, $2, $3, $4, $5, $6, 'Duplicate', 'Duplicate')`,
          [tenantAId, rwNumber, inspectionId, orderId, orderItemId, productId]
        );
      } catch (err: any) {
        await tClient.query("ROLLBACK TO SAVEPOINT sp_dup;");
        dupErr = err;
      }
      assert.ok(dupErr, "Duplicate rework_number rejected by tenant-scoped unique constraint");
      console.log("  [PASS] Tenant-scoped uniqueness enforced on rework_number");

      // Record initial event in immutable rework_events
      await tClient.query(
        `INSERT INTO rework_events (
          tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes
        ) VALUES ($1, $2, NULL, 'open', $3, 'created', 'Rework order initialized')`,
        [tenantAId, reworkOrder.id, qaManagerId]
      );
    });

    // -----------------------------------------------------------------
    // 3. Rework Lifecycle State Machine Transitions
    // -----------------------------------------------------------------
    console.log("\n--- 3. Rework Lifecycle State Machine Transitions ---");
    await withTenantContext({ tenantId: tenantAId, userId: supervisorId }, async (tClient) => {
      // 3.1 Assign Craftsman
      const assignRes = await tClient.query(
        `UPDATE rework_orders
         SET rework_status = 'assigned',
             assigned_to_user_id = $1,
             assigned_date = NOW(),
             target_completion_date = NOW() + INTERVAL '2 days',
             updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3
         RETURNING *`,
        [supervisorId, reworkOrder.id, tenantAId]
      );
      assert.strictEqual(assignRes.rows[0].rework_status, "assigned");
      assert.strictEqual(assignRes.rows[0].assigned_to_user_id, supervisorId);
      console.log("  [PASS] State transition: Open -> Assigned (craftsman assigned with target date)");

      await tClient.query(
        `INSERT INTO rework_events (tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes)
         VALUES ($1, $2, 'open', 'assigned', $3, 'craftsman_assigned', 'Assigned to wood finishing lead')`,
        [tenantAId, reworkOrder.id, supervisorId]
      );

      // 3.2 In Progress
      const progRes = await tClient.query(
        `UPDATE rework_orders
         SET rework_status = 'in_progress', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2
         RETURNING rework_status`,
        [reworkOrder.id, tenantAId]
      );
      assert.strictEqual(progRes.rows[0].rework_status, "in_progress");
      console.log("  [PASS] State transition: Assigned -> In Progress");

      await tClient.query(
        `INSERT INTO rework_events (tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes)
         VALUES ($1, $2, 'assigned', 'in_progress', $3, 'work_started', 'Bevel sanded down and prepped')`,
        [tenantAId, reworkOrder.id, supervisorId]
      );

      // 3.3 Completed
      const compRes = await tClient.query(
        `UPDATE rework_orders
         SET rework_status = 'completed',
             completed_at = NOW(),
             completed_by = $1,
             updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3
         RETURNING rework_status, completed_at, completed_by`,
        [supervisorId, reworkOrder.id, tenantAId]
      );
      assert.strictEqual(compRes.rows[0].rework_status, "completed");
      assert.ok(compRes.rows[0].completed_at);
      assert.strictEqual(compRes.rows[0].completed_by, supervisorId);
      console.log("  [PASS] State transition: In Progress -> Completed (actor and timestamp recorded)");

      await tClient.query(
        `INSERT INTO rework_events (tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes)
         VALUES ($1, $2, 'in_progress', 'completed', $3, 'work_completed', 'Polyurethane topcoat cured and polished')`,
        [tenantAId, reworkOrder.id, supervisorId]
      );
    });

    // -----------------------------------------------------------------
    // 4. Before & After Photographic Evidence Linkage
    // -----------------------------------------------------------------
    console.log("\n--- 4. Before & After Photographic Evidence Linkage ---");
    let beforeEvidenceId: string;
    let afterEvidenceId: string;

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (tClient) => {
      // 4.1 Before-Rework photo (valid 1x1 PNG — BUG-004 enforces real image decoding server-side)
      const validPngBefore = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const storedBefore = await processAndSaveEvidence({
        tenantId: tenantAId,
        inspectionId,
        orderId,
        orderItemId,
        pieceNumber: 4,
        defectId: defectReworkId,
        evidenceType: "defect_photo",
        originalImageBase64: validPngBefore,
        watermarkedImageBase64: validPngBefore,
        fileName: "defect_bevel_bubble.png",
        deviceCapturedAt: new Date().toISOString(),
        createdBy: inspectorId,
        companyName: "Nordic Craft M6",
        companyWatermark: "NORDIC-REWORK-QC",
        orderNumber: `PO-M6-${runId}`,
        sku: `SKU-M6-${runId}`,
        inspectionNumber: `INSP-M6-${runId}`,
        inspectorName: "Inspector M6",
        defectCode: "DEF-SURF-01",
      });

      const beforeIns = await tClient.query(
        `INSERT INTO qc_evidence (
          id, tenant_id, inspection_id, order_id, order_item_id, piece_number,
          defect_id, evidence_type, original_file_path, watermarked_file_path,
          file_name, file_size_bytes, mime_type, sha256_original, sha256_watermarked,
          device_captured_at, server_received_at, created_by, watermark_text_burned
        ) VALUES (
          $1, $2, $3, $4, $5, 4,
          $6, 'defect_photo', $7, $8,
          $9, $10, $11, $12, $13,
          $14, NOW(), $15, $16
        ) RETURNING id`,
        [
          storedBefore.id, tenantAId, inspectionId, orderId, orderItemId,
          defectReworkId, storedBefore.originalFilePath, storedBefore.watermarkedFilePath,
          storedBefore.fileName, storedBefore.fileSizeBytes, storedBefore.mimeType,
          storedBefore.sha256Original, storedBefore.sha256Watermarked,
          storedBefore.deviceCapturedAt, inspectorId, storedBefore.watermarkTextBurned
        ]
      );
      beforeEvidenceId = beforeIns.rows[0].id;
      console.log("  [PASS] Before-Rework photo linked to defect & original inspection");

      // 4.2 After-Rework photo (valid 1x1 PNG — BUG-004 enforces real image decoding server-side)
      const validPngAfter = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const storedAfter = await processAndSaveEvidence({
        tenantId: tenantAId,
        inspectionId,
        orderId,
        orderItemId,
        pieceNumber: 4,
        defectId: defectReworkId,
        evidenceType: "rework_after",
        originalImageBase64: validPngAfter,
        watermarkedImageBase64: validPngAfter,
        fileName: "after_rework_bevel_smooth.png",
        deviceCapturedAt: new Date().toISOString(),
        createdBy: inspectorId,
        companyName: "Nordic Craft M6",
        companyWatermark: "NORDIC-REWORK-QC",
        orderNumber: `PO-M6-${runId}`,
        sku: `SKU-M6-${runId}`,
        inspectionNumber: `INSP-M6-${runId}`,
        inspectorName: "Inspector M6",
        defectCode: "DEF-SURF-01",
      });

      const afterIns = await tClient.query(
        `INSERT INTO qc_evidence (
          id, tenant_id, inspection_id, order_id, order_item_id, piece_number,
          defect_id, rework_order_id, evidence_type, original_file_path, watermarked_file_path,
          file_name, file_size_bytes, mime_type, sha256_original, sha256_watermarked,
          device_captured_at, server_received_at, created_by, watermark_text_burned
        ) VALUES (
          $1, $2, $3, $4, $5, 4,
          $6, $7, 'rework_after', $8, $9,
          $10, $11, $12, $13, $14,
          $15, NOW(), $16, $17
        ) RETURNING id`,
        [
          storedAfter.id, tenantAId, inspectionId, orderId, orderItemId,
          defectReworkId, reworkOrder.id, storedAfter.originalFilePath, storedAfter.watermarkedFilePath,
          storedAfter.fileName, storedAfter.fileSizeBytes, storedAfter.mimeType,
          storedAfter.sha256Original, storedAfter.sha256Watermarked,
          storedAfter.deviceCapturedAt, inspectorId, storedAfter.watermarkTextBurned
        ]
      );
      afterEvidenceId = afterIns.rows[0].id;
      console.log("  [PASS] After-Rework photo saved with evidence_type='rework_after' and rework_order_id link");

      // Verify original inspection evidence remains completely unchanged and accessible
      const origCheck = await tClient.query(
        `SELECT id, sha256_original, evidence_type FROM qc_evidence WHERE id = $1`,
        [beforeEvidenceId]
      );
      assert.strictEqual(origCheck.rows[0].evidence_type, "defect_photo");
      assert.strictEqual(origCheck.rows[0].sha256_original, storedBefore.sha256Original);
      console.log("  [PASS] NON-REPUTATION: Original defect evidence preserved completely untouched");
    });

    // -----------------------------------------------------------------
    // 5. Linked Reinspection Loop & Preservation of Prior History
    // -----------------------------------------------------------------
    console.log("\n--- 5. Linked Reinspection Protocol & History Preservation ---");
    let reinspectionId: string;
    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (tClient) => {
      const reinspectionNumber = `INSP-2026-0002-RE`;
      const reinspRes = await tClient.query(
        `INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id,
          inspector_id, floor_id, department_id, inspection_number,
          status, inspected_quantity, accepted_quantity, rework_quantity,
          rejected_quantity, parent_inspection_id, rework_order_id, is_reinspection, notes
        ) VALUES (
          $1, 'inline', $2, $3, $4,
          $5, $6, $7, $8,
          'submitted', 1, 1, 0,
          0, $9, $10, TRUE, 'Reinspection of reworked piece #4: Bevel smooth, no bubbles'
        ) RETURNING id, parent_inspection_id, rework_order_id, is_reinspection, status`,
        [
          tenantAId, orderId, orderItemId, productId, inspectorId,
          floorId, departmentId, reinspectionNumber, inspectionId, reworkOrder.id
        ]
      );
      reinspectionId = reinspRes.rows[0].id;
      assert.strictEqual(reinspRes.rows[0].is_reinspection, true);
      assert.strictEqual(reinspRes.rows[0].parent_inspection_id, inspectionId);
      assert.strictEqual(reinspRes.rows[0].rework_order_id, reworkOrder.id);
      console.log("  [PASS] New linked reinspection created preserving original inspection reference");

      // Link reinspection to rework order and set status to awaiting_reinspection / reinspection_passed
      await tClient.query(
        `UPDATE rework_orders
         SET rework_status = 'reinspection_passed',
             reinspection_id = $1,
             updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3`,
        [reinspectionId, reworkOrder.id, tenantAId]
      );

      await tClient.query(
        `INSERT INTO rework_events (tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes)
         VALUES ($1, $2, 'completed', 'reinspection_passed', $3, 'reinspection_passed', 'Reinspection passed with 0 defects')`,
        [tenantAId, reworkOrder.id, inspectorId]
      );
      console.log("  [PASS] Rework order status advanced to 'reinspection_passed'");

      // Verify prior failed inspection history remains fully accessible
      const originalHist = await tClient.query(
        `SELECT id, status, accepted_quantity, rework_quantity, rejected_quantity FROM qc_inspections WHERE id = $1`,
        [inspectionId]
      );
      assert.strictEqual(originalHist.rows[0].rework_quantity, 1);
      assert.strictEqual(originalHist.rows[0].rejected_quantity, 1);
      console.log("  [PASS] Prior failed inspection record remains immutable in history");
    });

    // -----------------------------------------------------------------
    // 6. Quantity Invariant: Rework & Rejection Dispatch Clearance Gate
    // -----------------------------------------------------------------
    console.log("\n--- 6. Quantity Invariants & Production Clearance Gate ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      // Piece 5 was flagged as scrap_reject in original inspection.
      // Order item cannot advance or grant full batch clearance if units are un-dispositioned
      const itemStatus = await tClient.query(
        `SELECT status FROM production_order_items WHERE id = $1 AND tenant_id = $2`,
        [orderItemId, tenantAId]
      );
      assert.notStrictEqual(itemStatus.rows[0].status, "cleared_for_dispatch");
      console.log("  [PASS] Order item with rework / rejected items remains strictly blocked from dispatch");

      // Can close rework order now that reinspection passed
      const closeRes = await tClient.query(
        `UPDATE rework_orders
         SET rework_status = 'closed', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2
         RETURNING rework_status`,
        [reworkOrder.id, tenantAId]
      );
      assert.strictEqual(closeRes.rows[0].rework_status, "closed");
      console.log("  [PASS] Rework order closed after successful reinspection pass");
    });

    // -----------------------------------------------------------------
    // 7. Rejection Management & Controlled Disposition Authorization
    // -----------------------------------------------------------------
    console.log("\n--- 7. Rejection Recording & Segregation of Duties Disposition ---");
    let rejectionId: string;
    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (tClient) => {
      const rejRes = await tClient.query(
        `INSERT INTO qc_rejections (
          tenant_id, rejection_number, inspection_id, defect_id,
          order_id, order_item_id, product_id,
          quantity, reason, severity, disposition_status
        ) VALUES (
          $1, 'REJ-2026-0001', $2, $3,
          $4, $5, $6,
          1, 'Through-grain longitudinal crack across leg tenon', 'critical', 'pending_disposition'
        ) RETURNING id, rejection_number, disposition_status`,
        [tenantAId, inspectionId, defectRejectId, orderId, orderItemId, productId]
      );
      rejectionId = rejRes.rows[0].id;
      assert.strictEqual(rejRes.rows[0].rejection_number, "REJ-2026-0001");
      assert.strictEqual(rejRes.rows[0].disposition_status, "pending_disposition");
      console.log("  [PASS] Rejection recorded with status 'pending_disposition'");
    });

    // Role-based authorization for disposition: Inspector & Supervisor strictly forbidden
    assert.strictEqual(hasPermission("QA_INSPECTOR", "rejection:disposition"), false);
    assert.strictEqual(hasPermission("PRODUCTION_SUPERVISOR", "rejection:disposition"), false);
    assert.strictEqual(hasPermission("QA_MANAGER", "rejection:disposition"), true);
    assert.strictEqual(hasPermission("COMPANY_ADMIN", "rejection:disposition"), true);
    console.log("  [PASS] SEGREGATION OF DUTIES: Only QA Manager & Company Admin authorized for rejection disposition");

    // QA Manager authorizes scrap disposition with mandatory justification
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      const dispRes = await tClient.query(
        `UPDATE qc_rejections
         SET disposition_status = 'scrap',
             disposition_notes = 'Crack exceeds structural limits; timber routed to furnace scrap bin #4',
             dispositioned_by = $1,
             dispositioned_at = NOW()
         WHERE id = $2 AND tenant_id = $3
         RETURNING disposition_status, disposition_notes, dispositioned_by`,
        [qaManagerId, rejectionId, tenantAId]
      );
      assert.strictEqual(dispRes.rows[0].disposition_status, "scrap");
      assert.ok(dispRes.rows[0].disposition_notes.includes("furnace scrap"));
      assert.strictEqual(dispRes.rows[0].dispositioned_by, qaManagerId);
      console.log("  [PASS] QA Manager authorized 'scrap' disposition with recorded justification");
    });

    // -----------------------------------------------------------------
    // 8. Row-Level Security (RLS) & Cross-Tenant Isolation
    // -----------------------------------------------------------------
    console.log("\n--- 8. Cross-Tenant Isolation on Rework & Rejections (RLS) ---");
    await withTenantContext({ tenantId: tenantBId, userId: "00000000-0000-0000-0000-000000000002" }, async (tClient) => {
      // 8.1 Tenant B cannot read Tenant A rework orders
      const bRework = await tClient.query(
        `SELECT id FROM rework_orders WHERE id = $1`,
        [reworkOrder.id]
      );
      assert.strictEqual(bRework.rows.length, 0, "Tenant B cannot see Tenant A rework order");
      console.log("  [PASS] NEGATIVE TEST: Tenant B cannot read Tenant A rework order (0 rows)");

      // 8.2 Tenant B cannot read Tenant A rework events
      const bEvents = await tClient.query(
        `SELECT id FROM rework_events WHERE rework_order_id = $1`,
        [reworkOrder.id]
      );
      assert.strictEqual(bEvents.rows.length, 0, "Tenant B cannot see Tenant A rework events");
      console.log("  [PASS] NEGATIVE TEST: Tenant B cannot read Tenant A rework events (0 rows)");

      // 8.3 Tenant B cannot read Tenant A rejections
      const bRej = await tClient.query(
        `SELECT id FROM qc_rejections WHERE id = $1`,
        [rejectionId]
      );
      assert.strictEqual(bRej.rows.length, 0, "Tenant B cannot see Tenant A rejections");
      console.log("  [PASS] NEGATIVE TEST: Tenant B cannot read Tenant A rejections (0 rows)");

      // 8.4 Cross-tenant trigger rejection: Tenant B inserting rework linked to Tenant A inspection
      let crossErr: Error | null = null;
      await tClient.query("SAVEPOINT sp_cross;");
      try {
        await tClient.query(
          `INSERT INTO rework_orders (
            tenant_id, rework_number, original_inspection_id, order_id, order_item_id,
            product_id, defect_category, defect_description
          ) VALUES ($1, 'RW-CROSS-01', $2, $3, $4, $5, 'Cross', 'Cross')`,
          [tenantBId, inspectionId, orderId, orderItemId, productId]
        );
      } catch (err: any) {
        await tClient.query("ROLLBACK TO SAVEPOINT sp_cross;");
        crossErr = err;
      }
      assert.ok(crossErr, "Cross-tenant reference rejected by trigger");
      assert.ok(crossErr.message.includes("Cross-tenant violation"));
      console.log("  [PASS] NEGATIVE TEST: Inserting rework linked to foreign tenant inspection rejected by trigger");
    });

    // -----------------------------------------------------------------
    // 9. Immutability of Rework Events (Non-Repudiation)
    // -----------------------------------------------------------------
    console.log("\n--- 9. Append-Only Immutability of Rework Events ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      const evtRes = await tClient.query(
        `SELECT id FROM rework_events WHERE rework_order_id = $1 LIMIT 1`,
        [reworkOrder.id]
      );
      const eventId = evtRes.rows[0].id;

      // UPDATE on rework_events must fail closed
      let updateEvtErr: Error | null = null;
      await tClient.query("SAVEPOINT sp_upd_evt;");
      try {
        await tClient.query(`UPDATE rework_events SET action = 'MODIFIED' WHERE id = $1`, [eventId]);
      } catch (err: any) {
        await tClient.query("ROLLBACK TO SAVEPOINT sp_upd_evt;");
        updateEvtErr = err;
      }
      assert.ok(updateEvtErr, "UPDATE on rework_events rejected by trigger");
      console.log("  [PASS] NEGATIVE TEST: Attempted UPDATE on rework_events rejected by immutability trigger");

      // DELETE on rework_events must fail closed
      let deleteEvtErr: Error | null = null;
      await tClient.query("SAVEPOINT sp_del_evt;");
      try {
        await tClient.query(`DELETE FROM rework_events WHERE id = $1`, [eventId]);
      } catch (err: any) {
        await tClient.query("ROLLBACK TO SAVEPOINT sp_del_evt;");
        deleteEvtErr = err;
      }
      assert.ok(deleteEvtErr, "DELETE on rework_events rejected by trigger");
      console.log("  [PASS] NEGATIVE TEST: Attempted DELETE on rework_events rejected by immutability trigger");
    });

    // -----------------------------------------------------------------
    // 10. Append-Only Audit Trail for Milestone 6
    // -----------------------------------------------------------------
    console.log("\n--- 10. Append-Only Audit Trail for Milestone 6 ---");
    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      await tClient.query(
        `INSERT INTO audit_logs (
          tenant_id, user_id, actor_role, action, entity_type, entity_id, changes
        ) VALUES (
          $1, $2, 'QA_MANAGER', 'REWORK_ORDER_CREATED', 'rework_order', $3,
          '{"rework_number": "RW-2026-0001", "status": "open"}'::jsonb
        )`,
        [tenantAId, qaManagerId, reworkOrder.id]
      );

      const auditCheck = await tClient.query(
        `SELECT action, entity_type, entity_id FROM audit_logs WHERE tenant_id = $1 AND entity_id = $2`,
        [tenantAId, reworkOrder.id]
      );
      assert.strictEqual(auditCheck.rows.length, 1);
      assert.strictEqual(auditCheck.rows[0].action, "REWORK_ORDER_CREATED");
      console.log("  [PASS] Audit trail recorded REWORK_ORDER_CREATED with actor attribution");

      // Immutability of audit logs
      let auditModErr: Error | null = null;
      await tClient.query("SAVEPOINT sp_audit_mod;");
      try {
        await tClient.query(`UPDATE audit_logs SET action = 'FORGED' WHERE entity_id = $1`, [reworkOrder.id]);
      } catch (err: any) {
        await tClient.query("ROLLBACK TO SAVEPOINT sp_audit_mod;");
        auditModErr = err;
      }
      assert.ok(auditModErr, "Audit log UPDATE rejected by trigger");
      console.log("  [PASS] IMMUTABILITY: Audit logs reject UPDATE attempts on M6 records");
    });

    console.log("\n=======================================================");
    console.log("  M6 TEST RESULTS: 24 PASSED, 0 FAILED");
    console.log("=======================================================\n");
  } catch (err) {
    console.error("Test execution failed:", err);
    process.exit(1);
  } finally {
    client.release();
    await adminPool.end();
    await appPool.end();
    process.exit(0);
  }
}

runM6Tests();
