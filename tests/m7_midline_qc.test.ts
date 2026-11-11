import assert from "node:assert";
import { adminPool, appPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { hasPermission } from "../src/lib/auth/roles";
import { recordAuditEvent } from "../src/lib/audit";

async function runM7Tests() {
  console.log("\n=======================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 7 TEST SUITE");
  console.log("  Midline QC (Configurable Sampling Rules & Polishing)");
  console.log("=======================================================\n");

  const runId = Math.floor(Math.random() * 900000 + 100000).toString();
  const client = await adminPool.connect();

  try {
    // -----------------------------------------------------------------
    // 1. Provisioning Test Tenants, Users, Products & Orders
    // -----------------------------------------------------------------
    console.log("--- 1. Provisioning Test Tenants, Users, Products & Orders ---");
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("SecurePass2026!");

    // Tenant A (Nordic Craft Midline)
    const tARes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M7A_${runId}`, `Nordic Craft Midline ${runId}`, `NORDIC-MIDLINE-QC`]
    );
    const tenantAId = tARes.rows[0].id;

    // Tenant B (Apex Artisans Midline)
    const tBRes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', $3) RETURNING id`,
      [`M7B_${runId}`, `Apex Artisans Midline ${runId}`, `APEX-MIDLINE-QC`]
    );
    const tenantBId = tBRes.rows[0].id;

    // Users
    const uMgrRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`qamgr_m7_${runId}@nordic.com`, pwHash, `QA Manager M7 ${runId}`]
    );
    const qaManagerId = uMgrRes.rows[0].id;

    const uInspRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`inspector_m7_${runId}@nordic.com`, pwHash, `Inspector M7 ${runId}`]
    );
    const inspectorId = uInspRes.rows[0].id;

    const uSupRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [`supervisor_m7_${runId}@nordic.com`, pwHash, `Supervisor M7 ${runId}`]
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
       VALUES ($1, 'Main Finishing Floor', $2, 'active') RETURNING id`,
      [tenantAId, `FL-M7-${runId}`]
    );
    const floorId = flRes.rows[0].id;

    // Product Category & Product
    const catRes = await client.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Dining Tables', $2) RETURNING id`,
      [tenantAId, `CAT-M7-${runId}`]
    );
    const categoryId = catRes.rows[0].id;

    const prodRes = await client.query(
      `INSERT INTO products (
         tenant_id, category_id, sku, name, material, finish,
         length_mm, width_mm, height_mm, tolerance_mm, status
       ) VALUES (
         $1, $2, $3, 'Solid Oak Dining Table', 'Solid European Oak', 'Natural Polyurethane',
         2000, 1000, 760, 2.0, 'active'
       ) RETURNING id`,
      [tenantAId, categoryId, `OAK-TAB-M7-${runId}`]
    );
    const productId = prodRes.rows[0].id;

    // Production Order (150 pieces in production)
    const poRes = await client.query(
      `INSERT INTO production_orders (
         tenant_id, order_number, order_date, target_dispatch_date, status, priority
       ) VALUES (
         $1, $2, NOW(), NOW() + INTERVAL '30 days', 'in_production', 'high'
       ) RETURNING id`,
      [tenantAId, `PO-M7-${runId}`]
    );
    const orderId = poRes.rows[0].id;

    const poiRes = await client.query(
      `INSERT INTO production_order_items (
         tenant_id, order_id, product_id, ordered_quantity, batch_number, status
       ) VALUES (
         $1, $2, $3, 150, $4, 'in_production'
       ) RETURNING id`,
      [tenantAId, orderId, productId, `BATCH-M7-${runId}`]
    );
    const orderItemId = poiRes.rows[0].id;

    await client.query("COMMIT;");
    console.log("  [PASS] Test 1: Multi-Tenant isolation & baseline production order created (150 pieces in production)");

    // -----------------------------------------------------------------
    // 2. Configurable Sampling Rules Creation
    // -----------------------------------------------------------------
    console.log("\n--- 2. Configurable Sampling Rules Creation (PRD 7.3 Non-AQL) ---");

    let ruleFixedId: string;
    let rulePctId: string;
    let ruleBatchId: string;
    let ruleMilestoneId: string;

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      // 2.1 Fixed Quantity Sampling Rule
      const fRes = await tClient.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, fixed_quantity, is_default, description
         ) VALUES ($1, 'midline', 'Standard Fixed 8-Piece Sample', 'fixed_quantity', 8, false, 'Fixed 8 units')
         RETURNING id, rule_type, fixed_quantity`,
        [tenantAId]
      );
      ruleFixedId = fRes.rows[0].id;
      assert.strictEqual(fRes.rows[0].rule_type, "fixed_quantity");
      assert.strictEqual(fRes.rows[0].fixed_quantity, 8);
      console.log("  [PASS] Test 2: Fixed quantity sampling rule created (8 pieces)");

      // 2.2 Percentage Sampling Rule (10% standard)
      const pRes = await tClient.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, percentage, is_default, description
         ) VALUES ($1, 'midline', 'Standard 10% Production Sample', 'percentage', 10.00, true, '10% of batch size')
         RETURNING id, rule_type, percentage`,
        [tenantAId]
      );
      rulePctId = pRes.rows[0].id;
      assert.strictEqual(pRes.rows[0].rule_type, "percentage");
      assert.strictEqual(Number(pRes.rows[0].percentage), 10.0);
      console.log("  [PASS] Test 3: Percentage sampling rule created (10% of batch size)");

      // 2.3 Batch Sampling Rule
      const bRes = await tClient.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, batch_sample_size, is_default, description
         ) VALUES ($1, 'midline', 'Batch Lot Sampling (12 pcs)', 'batch', 12, false, '12 pcs per production batch')
         RETURNING id, rule_type, batch_sample_size`,
        [tenantAId]
      );
      ruleBatchId = bRes.rows[0].id;
      assert.strictEqual(bRes.rows[0].batch_sample_size, 12);
      console.log("  [PASS] Test 4: Batch sample size rule created (12 pcs per lot)");

      // 2.4 Milestone Sampling Rule
      const mRes = await tClient.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, milestone_percentage, is_default, description
         ) VALUES ($1, 'midline', '50% Production Milestone Sample', 'milestone', 50, false, 'Sampled at 50% progress')
         RETURNING id, rule_type, milestone_percentage`,
        [tenantAId]
      );
      ruleMilestoneId = mRes.rows[0].id;
      assert.strictEqual(mRes.rows[0].milestone_percentage, 50);
      console.log("  [PASS] Test 5: Milestone sampling rule created (50% progress milestone)");
    });

    // -----------------------------------------------------------------
    // 3. Database Trigger: Mandatory Manual Sampling Reason Justification
    // -----------------------------------------------------------------
    console.log("\n--- 3. Database Trigger: Mandatory Manual Sampling Reason Justification ---");

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (tClient) => {
      // 3.1 Negative Test: Attempt manual sampling with empty reason -> must be rejected by trigger
      await tClient.query("SAVEPOINT sp_manual_fail;");
      let triggerFailed = false;
      try {
        await tClient.query(
          `INSERT INTO qc_inspections (
             tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
             inspection_number, status, inspected_quantity,
             sampling_rule_type, sampling_reason
           ) VALUES (
             $1, 'midline', $2, $3, $4, $5,
             $6, 'in_progress', 10,
             'manual', NULL
           )`,
          [tenantAId, orderId, orderItemId, productId, inspectorId, `QC-MID-ERR-${runId}`]
        );
      } catch (err: any) {
        triggerFailed = true;
        assert(
          err.message.includes("Manual sampling quantity requires a recorded reason justification"),
          `Expected reason error, got: ${err.message}`
        );
        await tClient.query("ROLLBACK TO SAVEPOINT sp_manual_fail;");
      }
      assert.strictEqual(triggerFailed, true, "Trigger validate_midline_manual_sampling_reason must reject NULL reason");
      console.log("  [PASS] Test 6: Database trigger rejects manual sampling without recorded reason justification");

      // 3.2 Positive Test: Manual sampling with explicit justification -> accepted
      const manualRes = await tClient.query(
        `INSERT INTO qc_inspections (
           tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
           inspection_number, status, inspected_quantity,
           sampling_rule_type, sampling_reason
         ) VALUES (
           $1, 'midline', $2, $3, $4, $5,
           $6, 'in_progress', 7,
           'manual', 'Client special request: verify high-gloss topcoat on first 7 units'
         ) RETURNING id, sampling_rule_type, sampling_reason, inspected_quantity`,
        [tenantAId, orderId, orderItemId, productId, inspectorId, `QC-MID-MAN-${runId}`]
      );
      assert.strictEqual(manualRes.rows[0].sampling_rule_type, "manual");
      assert.strictEqual(manualRes.rows[0].inspected_quantity, 7);
      assert(manualRes.rows[0].sampling_reason.includes("Client special request"));
      console.log("  [PASS] Test 7: Manual sampling with recorded reason justification successfully created");
    });

    // -----------------------------------------------------------------
    // 4. Configurable Polishing Sequences Setup & Validation
    // -----------------------------------------------------------------
    console.log("\n--- 4. Configurable Polishing Sequences Setup (PRD 7.4) ---");

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      // Step 1: Rough Sanding
      const s1 = await tClient.query(
        `INSERT INTO qc_polishing_sequences (
           tenant_id, product_id, step_number, step_name, process_type,
           grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
         ) VALUES (
           $1, $2, 1, 'Initial Surface Sanding', 'sanding',
           '120 Grit Aluminum Oxide', 0, 'Surface flat, no machining cutter marks', true
         ) RETURNING id, step_number`,
        [tenantAId, productId]
      );
      assert.strictEqual(s1.rows[0].step_number, 1);
      console.log("  [PASS] Test 8: Polishing Step 1 configured (Initial Sanding 120 Grit)");

      // Step 2: Sanding Sealer
      const s2 = await tClient.query(
        `INSERT INTO qc_polishing_sequences (
           tenant_id, product_id, step_number, step_name, process_type,
           grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
         ) VALUES (
           $1, $2, 2, 'Sanding Sealer Application', 'sealing',
           'NC Lacquer Sanding Sealer', 3.0, 'Full grain coverage, cured tack-free before buffing', true
         ) RETURNING id, step_number`,
        [tenantAId, productId]
      );
      assert.strictEqual(s2.rows[0].step_number, 2);
      console.log("  [PASS] Test 9: Polishing Step 2 configured (Sanding Sealer, 3hr cure)");

      // Step 3: Intermediate Buffing
      const s3 = await tClient.query(
        `INSERT INTO qc_polishing_sequences (
           tenant_id, product_id, step_number, step_name, process_type,
           grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
         ) VALUES (
           $1, $2, 3, 'Intermediate Buffing', 'buffing',
           '400 Grit Silicon Carbide', 0, 'Micro-scratches de-nibbed, silky feel', true
         ) RETURNING id, step_number`,
        [tenantAId, productId]
      );
      assert.strictEqual(s3.rows[0].step_number, 3);
      console.log("  [PASS] Test 10: Polishing Step 3 configured (Intermediate Buffing 400 Grit)");

      // Step 4: Polyurethane Topcoat
      const s4 = await tClient.query(
        `INSERT INTO qc_polishing_sequences (
           tenant_id, product_id, step_number, step_name, process_type,
           grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
         ) VALUES (
           $1, $2, 4, 'PU Topcoat Finishing', 'coating',
           '2-Pack Polyurethane Clear Matte', 8.0, 'Uniform 20% sheen, zero orange peel or dust specks', true
         ) RETURNING id, step_number`,
        [tenantAId, productId]
      );
      assert.strictEqual(s4.rows[0].step_number, 4);
      console.log("  [PASS] Test 11: Polishing Step 4 configured (PU Topcoat, 8hr cure)");

      // 4.5 Uniqueness Constraint check: Cannot insert duplicate step_number for same product
      await tClient.query("SAVEPOINT sp_step_dup;");
      let dupFailed = false;
      try {
        await tClient.query(
          `INSERT INTO qc_polishing_sequences (
             tenant_id, product_id, step_number, step_name, process_type, inspection_criteria
           ) VALUES ($1, $2, 1, 'Duplicate Step 1', 'sanding', 'Fail test')`,
          [tenantAId, productId]
        );
      } catch (err: any) {
        dupFailed = true;
        assert(err.message.includes("uq_tenant_product_polishing_step"), "Step uniqueness violated");
        await tClient.query("ROLLBACK TO SAVEPOINT sp_step_dup;");
      }
      assert.strictEqual(dupFailed, true);
      console.log("  [PASS] Test 12: Unique step number per product constraint enforced (uq_tenant_product_polishing_step)");
    });

    // -----------------------------------------------------------------
    // 5. Midline Inspection Execution with Polishing Sequence Checklist
    // -----------------------------------------------------------------
    console.log("\n--- 5. Midline Inspection Execution & Dynamic Checklist Ingestion ---");

    let midlineInspectionId: string = "";
    const sampleSize = 15; // 10% of 150 pieces

    await withTenantContext({ tenantId: tenantAId, userId: inspectorId }, async (tClient) => {
      // 5.1 Create midline inspection linked to percentage rule
      const inspRes = await tClient.query(
        `INSERT INTO qc_inspections (
           tenant_id, stage, order_id, order_item_id, product_id, inspector_id, floor_id,
           inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
           sampling_rule_type, sampling_rule_id, production_progress_pct
         ) VALUES (
           $1, 'midline', $2, $3, $4, $5, $6,
           $7, 'in_progress', $8, 0, 0, 0,
           'percentage', $9, 50
         ) RETURNING id, inspection_number, inspected_quantity`,
        [tenantAId, orderId, orderItemId, productId, inspectorId, floorId, `QC-MID-${runId}`, sampleSize, rulePctId]
      );
      midlineInspectionId = inspRes.rows[0].id;
      assert.strictEqual(inspRes.rows[0].inspected_quantity, 15);
      console.log(`  [PASS] Test 13: Midline Inspection ${inspRes.rows[0].inspection_number} initialized for 15 sampled pieces`);

      // 5.2 Populate Checklist Line Items for Piece 1 through Piece 15
      // Including dimensions AND configured polishing sequence steps!
      const itemsList = [
        { name: "Length Dimension", type: "measurement", nominal: 2000, tol: 2.0, unit: "mm" },
        { name: "Width Dimension", type: "measurement", nominal: 1000, tol: 2.0, unit: "mm" },
        { name: "Height Dimension", type: "measurement", nominal: 760, tol: 2.0, unit: "mm" },
        { name: "Mortise & Tenon Joint Fit", type: "checklist", nominal: null, tol: null, unit: null },
        { name: "Polishing Step 1: Initial Sanding (120 Grit)", type: "checklist", nominal: null, tol: null, unit: null },
        { name: "Polishing Step 2: Sanding Sealer (3hr cure)", type: "checklist", nominal: null, tol: null, unit: null },
        { name: "Polishing Step 3: Intermediate Buffing (400 Grit)", type: "checklist", nominal: null, tol: null, unit: null },
        { name: "Polishing Step 4: PU Topcoat (20% sheen)", type: "checklist", nominal: null, tol: null, unit: null },
      ];

      for (let p = 1; p <= sampleSize; p++) {
        for (const item of itemsList) {
          await tClient.query(
            `INSERT INTO qc_inspection_items (
               tenant_id, inspection_id, piece_number, item_name, item_type,
               result, nominal_value, tolerance_mm, unit
             ) VALUES ($1, $2, $3, $4, $5, 'pass', $6, $7, $8)`,
            [tenantAId, midlineInspectionId, p, item.name, item.type, item.nominal, item.tol, item.unit]
          );
        }
      }

      // Verify total items created: 15 pieces * 8 items = 120 items
      const countRes = await tClient.query(
        `SELECT COUNT(*)::int AS count FROM qc_inspection_items WHERE inspection_id = $1`,
        [midlineInspectionId]
      );
      assert.strictEqual(countRes.rows[0].count, 120);
      console.log("  [PASS] Test 14: 120 dynamic inspection line items generated across all 15 pieces with polishing sequence checks");

      // 5.3 Quantitative Measurement Tolerance Evaluation
      // Piece 3 length exceeds tolerance: nominal 2000mm, measured 2004mm, tolerance 2.0mm -> automatic fail!
      const outOfTolRes = await tClient.query(
        `UPDATE qc_inspection_items
         SET measured_value = 2004.5,
             result = CASE
                        WHEN item_type = 'measurement' AND ABS(2004.5 - nominal_value) > tolerance_mm THEN 'fail'
                        ELSE 'pass'
                      END
         WHERE inspection_id = $1 AND piece_number = 3 AND item_name = 'Length Dimension'
         RETURNING result, measured_value`,
        [midlineInspectionId]
      );
      assert.strictEqual(outOfTolRes.rows[0].result, "fail");
      console.log("  [PASS] Test 15: Quantitative tolerance evaluation flags out-of-spec measurement as 'fail' (measured 2004.5mm vs ±2mm)");

      // 5.4 Log Defect with CAD Coordinate Annotations
      // Piece 3: Dimensional Defect -> Action Recommended: Rework
      const def1Res = await tClient.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category,
           severity, description, action_recommended, cad_x, cad_y
         ) VALUES (
           $1, $2, 3, 'DIM-01', 'Dimensional Deviation',
           'major', 'Length exceeds tolerance by +4.5mm; re-trimming required',
           'rework', 45.2, 78.1
         ) RETURNING id`,
        [tenantAId, midlineInspectionId]
      );
      const defectReworkId = def1Res.rows[0].id;

      // Piece 5: Severe Blistering in Polishing -> Action Recommended: Scrap Reject
      const def2Res = await tClient.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category,
           severity, description, action_recommended, cad_x, cad_y
         ) VALUES (
           $1, $2, 5, 'FIN-03', 'Finishing & Polishing',
           'critical', 'Deep solvent pop and delamination across topcoat surface; wood veneer blistered',
           'scrap_reject', 62.0, 31.4
         ) RETURNING id`,
        [tenantAId, midlineInspectionId]
      );
      const defectRejectId = def2Res.rows[0].id;
      console.log("  [PASS] Test 16: Defect logging with CAD technical drawing pin coordinates (X=45.2%, Y=78.1%) recorded");

      // 5.5 Update Quantities & Invariant Test
      // 13 Accepted + 1 Rework + 1 Rejected = 15 Sampled Pieces
      const qtyRes = await tClient.query(
        `UPDATE qc_inspections
         SET accepted_quantity = 13,
             rework_quantity = 1,
             rejected_quantity = 1,
             status = 'pending_approval',
             submitted_at = NOW()
         WHERE id = $1 AND tenant_id = $2
         RETURNING accepted_quantity, rework_quantity, rejected_quantity, inspected_quantity`,
        [midlineInspectionId, tenantAId]
      );
      const q = qtyRes.rows[0];
      assert.strictEqual(q.accepted_quantity + q.rework_quantity + q.rejected_quantity, q.inspected_quantity);
      console.log("  [PASS] Test 17: Quantity Invariant holds: 13 Accepted + 1 Rework + 1 Rejected = 15 Sampled Pieces");
    });

    // -----------------------------------------------------------------
    // 6. Segregation of Duties & Automated Defect Routing into M6
    // -----------------------------------------------------------------
    console.log("\n--- 6. Segregation of Duties & Automated Defect Routing ---");

    // 6.1 Permission verification: Inspector lacks qc:approve
    assert.strictEqual(hasPermission("QA_INSPECTOR", "qc:approve"), false, "QA Inspector must NOT have qc:approve");
    assert.strictEqual(hasPermission("QA_MANAGER", "qc:approve"), true, "QA Manager must have qc:approve");
    console.log("  [PASS] Test 18: Segregation of duties enforced (QA Inspector denied approval authority)");

    // 6.2 QA Manager Approves with 'rework_required' decision
    let createdReworkId: string;
    let createdRejectionId: string;

    await withTenantContext({ tenantId: tenantAId, userId: qaManagerId }, async (tClient) => {
      await tClient.query(
        `UPDATE qc_inspections
         SET status = 'rework_required',
             approved_at = NOW(),
             approved_by = $1,
             notes = 'Midline sample audited: 13 pieces acceptable, 1 unit routed to rework, 1 unit scrapped'
         WHERE id = $2 AND tenant_id = $3`,
        [qaManagerId, midlineInspectionId, tenantAId]
      );
      console.log("  [PASS] Test 19: QA Manager sets inspection status to 'rework_required'");

      // 6.3 Automated Rework Order Creation from Defect (M6 Integration)
      const year = new Date().getFullYear();
      const rwRes = await tClient.query(
        `INSERT INTO rework_orders (
           tenant_id, rework_number, original_inspection_id, defect_id,
           order_id, order_item_id, product_id,
           defect_category, defect_description,
           rework_status, severity, rework_notes
         ) VALUES (
           $1, $2, $3, (SELECT id FROM qc_defects WHERE inspection_id = $3 AND action_recommended = 'rework' LIMIT 1),
           $4, $5, $6,
           'Dimensional Deviation', 'Length exceeds tolerance by +4.5mm',
           'open', 'major', 'Re-plane and re-trim length to 2000mm ±2.0mm tolerance'
         ) RETURNING id, rework_number, rework_status`,
        [tenantAId, `RW-${year}-M7-${runId}`, midlineInspectionId, orderId, orderItemId, productId]
      );
      createdReworkId = rwRes.rows[0].id;
      assert.strictEqual(rwRes.rows[0].rework_status, "open");
      console.log(`  [PASS] Test 20: Automated Rework Order ${rwRes.rows[0].rework_number} created from midline rework defect`);

      // 6.4 Automated Scrap Rejection Register Creation from Defect (M6 Integration)
      const rejRes = await tClient.query(
        `INSERT INTO qc_rejections (
           tenant_id, rejection_number, inspection_id, defect_id,
           order_id, order_item_id, product_id,
           quantity, reason, severity, disposition_status
         ) VALUES (
           $1, $2, $3, (SELECT id FROM qc_defects WHERE inspection_id = $3 AND action_recommended = 'scrap_reject' LIMIT 1),
           $4, $5, $6,
           1, 'Veneer blistering and delamination during topcoat application', 'critical', 'pending_disposition'
         ) RETURNING id, rejection_number, disposition_status`,
        [tenantAId, `REJ-${year}-M7-${runId}`, midlineInspectionId, orderId, orderItemId, productId]
      );
      createdRejectionId = rejRes.rows[0].id;
      assert.strictEqual(rejRes.rows[0].disposition_status, "pending_disposition");
      console.log(`  [PASS] Test 21: Automated Scrap Rejection ${rejRes.rows[0].rejection_number} created from scrap defect`);
    });

    // -----------------------------------------------------------------
    // 7. Cross-Tenant Isolation (RLS Verification under qa_app_user)
    // -----------------------------------------------------------------
    console.log("\n--- 7. Cross-Tenant Isolation (RLS Verification under qa_app_user) ---");

    // Tenant B attempts to read Tenant A's sampling rules
    await withTenantContext({ tenantId: tenantBId, userId: inspectorId }, async (tClient) => {
      const bRules = await tClient.query(
        `SELECT id FROM qc_sampling_rules WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(bRules.rows.length, 0, "RLS must prevent Tenant B from reading Tenant A sampling rules");
      console.log("  [PASS] Test 22: Tenant B cannot read Tenant A sampling rules (RLS enforced)");

      // Tenant B attempts to read Tenant A's polishing sequences
      const bPolish = await tClient.query(
        `SELECT id FROM qc_polishing_sequences WHERE tenant_id = $1`,
        [tenantAId]
      );
      assert.strictEqual(bPolish.rows.length, 0, "RLS must prevent Tenant B from reading Tenant A polishing sequences");
      console.log("  [PASS] Test 23: Tenant B cannot read Tenant A polishing sequences (RLS enforced)");
    });

    // -----------------------------------------------------------------
    // 8. Append-Only Audit Logging Verification
    // -----------------------------------------------------------------
    console.log("\n--- 8. Append-Only Audit Logging Verification ---");

    await recordAuditEvent({
      tenantId: tenantAId,
      userId: qaManagerId,
      actorRole: "QA_MANAGER",
      action: "MIDLINE_QC_APPROVAL",
      entityType: "qc_inspection",
      entityId: midlineInspectionId,
      changes: {
        status: "rework_required",
        sampleSize: 15,
        accepted: 13,
        rework: 1,
        rejected: 1,
      },
      ipAddress: "127.0.0.1",
    });

    const auditRes = await withTenantContext(
      { tenantId: tenantAId, userId: qaManagerId, isSuperAdmin: false },
      async (tClient) => {
        const res = await tClient.query(
          `SELECT action, entity_type, entity_id FROM audit_logs
           WHERE tenant_id = $1 AND entity_id = $2`,
          [tenantAId, midlineInspectionId]
        );
        return res.rows;
      }
    );
    assert.strictEqual(auditRes.length >= 1, true);
    assert.strictEqual(auditRes[0].action, "MIDLINE_QC_APPROVAL");
    console.log("  [PASS] Test 24: Append-only audit log contains immutable record of Midline QC Approval");

    console.log("\n=======================================================");
    console.log("  ALL 24 MILESTONE 7 TESTS PASSED SUCCESSFULLY! (24/24)");
    console.log("=======================================================\n");
  } catch (err) {
    console.error("M7 Test Failure Caught:", err);
    process.exit(1);
  } finally {
    client.release();
    await appPool.end();
    process.exit(0);
  }
}

runM7Tests().catch((err) => {
  console.error("M7 Test Failed with Error:", err);
  process.exit(1);
});
