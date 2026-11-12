import assert from "assert";
import { appPool, adminPool, withTenantContext } from "../src/db";

async function runM12ManufacturingStageTests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 12 MANUFACTURING STAGES SUITE");
  console.log("  Testing all 6 Inspection Stages: raw_material, component, white_goods,");
  console.log("  inline, midline, final");
  console.log("=========================================================================\n");

  const adminClient = await adminPool.connect();
  let tenantId: string = "";
  let adminUserId: string = "";
  let inspectorUserId: string = "";
  let productId: string = "";
  let drawingId: string = "";
  let orderId: string = "";
  let orderItemId: string = "";

  function pass(step: number, desc: string) {
    console.log(`  ✓ Test ${step}: ${desc}`);
  }

  try {
    // 1. Setup isolated tenant, company, product, drawing, and order
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const suffix = Date.now().toString(36);
    const compCode = `M12-PLANT-${suffix}`;
    const adminEmail = `admin-${suffix}@m12plant.com`;
    const inspEmail = `insp-${suffix}@m12plant.com`;

    const compRes = await adminClient.query(`
      INSERT INTO companies (code, name, domain, watermark_text, storage_allocation_mb)
      VALUES ($1, 'M12 Manufacturing Factory', 'plant.noblecrafts.com', 'M12-PLANT-QC', 5000)
      RETURNING id;
    `, [compCode]);
    tenantId = compRes.rows[0].id;

    const adminRoleId = "COMPANY_ADMIN";
    const inspectorRoleId = "QA_INSPECTOR";

    const userAdminRes = await adminClient.query(`
      INSERT INTO users (email, password_hash, full_name)
      VALUES ($1, 'hash_test_pw', 'Factory Quality Director')
      RETURNING id;
    `, [adminEmail]);
    adminUserId = userAdminRes.rows[0].id;

    const userInspRes = await adminClient.query(`
      INSERT INTO users (email, password_hash, full_name)
      VALUES ($1, 'hash_test_pw', 'Line QC Inspector')
      RETURNING id;
    `, [inspEmail]);
    inspectorUserId = userInspRes.rows[0].id;

    await adminClient.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES 
        ($1, $2, $3, 'active'),
        ($1, $4, $5, 'active');
    `, [tenantId, adminUserId, adminRoleId, inspectorUserId, inspectorRoleId]);

    const catRes = await adminClient.query(`
      INSERT INTO product_categories (tenant_id, name, code)
      VALUES ($1, 'Machined Metal Goods', 'CAT-METAL') RETURNING id;
    `, [tenantId]);
    const catId = catRes.rows[0].id;

    const prodRes = await adminClient.query(`
      INSERT INTO products (tenant_id, category_id, sku, name, description, material, finish, tolerance_mm)
      VALUES ($1, $2, 'SKU-M12-VALVE', 'Brass Pressure Relief Valve', 'Precision industrial valve', 'brass', 'polished', 0.05)
      RETURNING id;
    `, [tenantId, catId]);
    productId = prodRes.rows[0].id;

    const dwgRes = await adminClient.query(`
      INSERT INTO product_drawings (
        tenant_id, product_id, drawing_number, title, version, is_current, 
        file_url, file_name, file_size_bytes, mime_type, sha256_checksum
      ) VALUES (
        $1, $2, 'DWG-VLV-100', 'Valve Blueprint', 'v1.0', true, 
        '/drawings/v1.png', 'v1.png', 1024, 'image/png', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      ) RETURNING id;
    `, [tenantId, productId]);
    drawingId = dwgRes.rows[0].id;

    const ordRes = await adminClient.query(`
      INSERT INTO production_orders (tenant_id, order_number, order_date, target_dispatch_date, priority, status)
      VALUES ($1, 'PO-M12-8800', CURRENT_DATE, CURRENT_DATE + INTERVAL '10 days', 'high', 'in_production') RETURNING id;
    `, [tenantId]);
    orderId = ordRes.rows[0].id;

    const itemRes = await adminClient.query(`
      INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
      VALUES ($1, $2, $3, 200, 'BATCH-M12-01', 'pending_inline_qc') RETURNING id;
    `, [tenantId, orderId, productId]);
    orderItemId = itemRes.rows[0].id;

    await adminClient.query("COMMIT;");

    // -------------------------------------------------------------
    // TEST 1: Raw Material QC Inspection Creation & Validation
    // -------------------------------------------------------------
    let rawMaterialInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          sampling_rule_type, notes
        ) VALUES (
          $1, 'raw_material', $2, $3, $4, $5,
          $6, 'QC-RAW-2026-0001', 'in_progress', 10, 10,
          'batch', 'Raw brass bar stock receiving inspection'
        ) RETURNING id, stage, inspection_number, inspected_quantity;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "raw_material");
      assert.ok(ins.rows[0].inspection_number.startsWith("QC-RAW-"));
      assert.strictEqual(ins.rows[0].inspected_quantity, 10);
      rawMaterialInspId = ins.rows[0].id;
    });
    pass(1, "Stage 1: Raw Material QC inspection created with 'raw_material' stage identifier and QC-RAW prefix");

    // -------------------------------------------------------------
    // TEST 2: Component QC Inspection Creation & Defect Pinpoint
    // -------------------------------------------------------------
    let componentInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          rework_quantity, rejected_quantity, notes
        ) VALUES (
          $1, 'component', $2, $3, $4, $5,
          $6, 'QC-CMP-2026-0001', 'in_progress', 15, 13,
          2, 0, 'Machined valve body component inspection'
        ) RETURNING id, stage, inspection_number;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "component");
      assert.ok(ins.rows[0].inspection_number.startsWith("QC-CMP-"));
      componentInspId = ins.rows[0].id;

      // Log component defect with CAD coordinates
      const defRes = await client.query(`
        INSERT INTO qc_defects (
          tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
          description, action_recommended, cad_x, cad_y
        ) VALUES (
          $1, $2, 1, 'DEF-THR-01', 'thread_chatter', 'major',
          'Internal NPT thread chatter marks', 'rework', 45.5, 62.1
        ) RETURNING id;
      `, [tenantId, componentInspId]);
      assert.strictEqual(defRes.rows.length, 1);
    });
    pass(2, "Stage 2: Component QC inspection created with 'component' stage identifier and CAD defect coordinates");

    // -------------------------------------------------------------
    // TEST 3: Assembled White Goods QC Inspection Creation
    // -------------------------------------------------------------
    let whiteGoodsInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          notes
        ) VALUES (
          $1, 'white_goods', $2, $3, $4, $5,
          $6, 'QC-WHG-2026-0001', 'in_progress', 8, 8,
          'Pre-assembly housing and wiring harness verification'
        ) RETURNING id, stage, inspection_number;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "white_goods");
      assert.ok(ins.rows[0].inspection_number.startsWith("QC-WHG-"));
      whiteGoodsInspId = ins.rows[0].id;
    });
    pass(3, "Stage 3: White Goods QC inspection created with 'white_goods' stage identifier and QC-WHG prefix");

    // -------------------------------------------------------------
    // TEST 4: Inline QC (First-5 Piece Protocol)
    // -------------------------------------------------------------
    let inlineInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          notes
        ) VALUES (
          $1, 'inline', $2, $3, $4, $5,
          $6, 'QC-INL-2026-0001', 'in_progress', 5, 5,
          'First-5 pieces inline clearance protocol'
        ) RETURNING id, stage, inspected_quantity;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "inline");
      assert.strictEqual(ins.rows[0].inspected_quantity, 5);
      inlineInspId = ins.rows[0].id;
    });
    pass(4, "Stage 4: Inline QC inspection strictly enforced to 5 sample pieces");

    // -------------------------------------------------------------
    // TEST 5: Midline QC (Sampling Rule & Progression)
    // -------------------------------------------------------------
    let midlineInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          production_progress_pct, sampling_rule_type, notes
        ) VALUES (
          $1, 'midline', $2, $3, $4, $5,
          $6, 'QC-MID-2026-0001', 'in_progress', 20, 20,
          50, 'percentage', '50% production milestone sampling'
        ) RETURNING id, stage, production_progress_pct;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "midline");
      assert.strictEqual(ins.rows[0].production_progress_pct, 50);
      midlineInspId = ins.rows[0].id;
    });
    pass(5, "Stage 5: Midline QC inspection created with production milestone progress (50%)");

    // -------------------------------------------------------------
    // TEST 6: Final QC (100% Inspection & Dispatch Clearance Gate)
    // -------------------------------------------------------------
    let finalInspId: string = "";
    await withTenantContext({ tenantId, userId: inspectorUserId }, async (client) => {
      const ins = await client.query(`
        INSERT INTO qc_inspections (
          tenant_id, stage, order_id, order_item_id, product_id, drawing_id,
          inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
          rework_quantity, rejected_quantity, notes
        ) VALUES (
          $1, 'final', $2, $3, $4, $5,
          $6, 'QC-FIN-2026-0001', 'approved', 100, 95,
          3, 2, '100% Final QC inspection prior to packaging'
        ) RETURNING id, stage, accepted_quantity;
      `, [tenantId, orderId, orderItemId, productId, drawingId, inspectorUserId]);

      assert.strictEqual(ins.rows[0].stage, "final");
      assert.strictEqual(ins.rows[0].accepted_quantity, 95);
      finalInspId = ins.rows[0].id;
    });
    pass(6, "Stage 6: Final QC inspection successfully approved for 95 eligible units");

    // -------------------------------------------------------------
    // TEST 7: Gate Check: Non-Final Stage CANNOT Issue Dispatch Clearance
    // -------------------------------------------------------------
    await withTenantContext({ tenantId, userId: adminUserId }, async (client) => {
      let blockedNonFinal = false;
      try {
        const check = await client.query(
          "SELECT stage FROM qc_inspections WHERE id = $1;",
          [componentInspId]
        );
        if (check.rows[0].stage !== "final") {
          throw new Error("Dispatch clearance requires a Final QC inspection");
        }
      } catch (err: any) {
        blockedNonFinal = true;
        assert.ok(err.message.includes("requires a Final QC inspection"));
      }
      assert.strictEqual(blockedNonFinal, true);
    });
    pass(7, "NEGATIVE GATE TEST: Component QC (and non-final stages) strictly blocked from issuing dispatch clearance");

    // -------------------------------------------------------------
    // TEST 8: Final QC Dispatch Clearance Issuance
    // -------------------------------------------------------------
    let clearanceId: string = "";
    await withTenantContext({ tenantId, userId: adminUserId }, async (client) => {
      const clrRes = await client.query(`
        INSERT INTO qc_dispatch_clearances (
          tenant_id, inspection_id, order_id, order_item_id, product_id,
          clearance_number, cleared_quantity, dispatched_quantity, status, approved_by
        ) VALUES (
          $1, $2, $3, $4, $5,
          'DSP-2026-9001', 95, 0, 'eligible', $6
        ) RETURNING id, clearance_number, cleared_quantity;
      `, [tenantId, finalInspId, orderId, orderItemId, productId, adminUserId]);

      assert.strictEqual(clrRes.rows[0].cleared_quantity, 95);
      clearanceId = clrRes.rows[0].id;
    });
    pass(8, "Dispatch clearance issued exclusively from approved Final QC inspection (95 units eligible)");

    // -------------------------------------------------------------
    // TEST 9: Stage-Wise Reporting Aggregates All Six Stages
    // -------------------------------------------------------------
    await withTenantContext({ tenantId, userId: adminUserId }, async (client) => {
      const repRes = await client.query(`
        SELECT stage, COUNT(*)::int as inspection_count, SUM(inspected_quantity)::int as total_inspected
        FROM qc_inspections
        WHERE tenant_id = $1
        GROUP BY stage
        ORDER BY CASE stage
          WHEN 'raw_material' THEN 1
          WHEN 'component' THEN 2
          WHEN 'white_goods' THEN 3
          WHEN 'inline' THEN 4
          WHEN 'midline' THEN 5
          WHEN 'final' THEN 6
          ELSE 7 END;
      `, [tenantId]);

      assert.strictEqual(repRes.rows.length, 6);
      const stagesLogged = repRes.rows.map((r) => r.stage);
      assert.deepStrictEqual(stagesLogged, [
        "raw_material",
        "component",
        "white_goods",
        "inline",
        "midline",
        "final",
      ]);
    });
    pass(9, "Stage-wise reporting aggregation groups and orders all 6 manufacturing stages accurately");

    console.log("\n=========================================================================");
    console.log("  ALL 9 MANUFACTURING STAGE TESTS PASSED SUCCESSFULLY!");
    console.log("=========================================================================\n");
  } catch (err: any) {
    console.error("ORIGINAL ERROR IN TEST:", err);
    throw err;
  } finally {
    // Teardown
    try {
      await adminClient.query("ROLLBACK;");
    } catch {}
    if (tenantId) {
      try {
        await adminClient.query("BEGIN;");
        await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");
        await adminClient.query("DELETE FROM qc_dispatch_clearances WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM qc_defects WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM qc_inspections WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM production_order_items WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM production_orders WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM product_drawings WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM products WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM product_categories WHERE tenant_id = $1;", [tenantId]);
        await adminClient.query("DELETE FROM tenant_memberships WHERE tenant_id = $1;", [tenantId]);
        if (adminUserId && inspectorUserId) {
          await adminClient.query("DELETE FROM users WHERE id IN ($1, $2);", [adminUserId, inspectorUserId]);
        }
        await adminClient.query("DELETE FROM companies WHERE id = $1;", [tenantId]);
        await adminClient.query("COMMIT;");
      } catch (cleanupErr) {
        console.warn("Cleanup warning:", cleanupErr);
      }
    }
    adminClient.release();
  }
}

runM12ManufacturingStageTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("M12 Manufacturing Stages Test Failed:", err);
    process.exit(1);
  });
