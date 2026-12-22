import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";

export async function seedSeniorStaging() {
  if (process.env.QA_CI_FRESH_DATABASE === "true" && process.env.CI !== "true") {
    throw new Error("Fresh CI fixture mode is only available in CI.");
  }
  console.log("=========================================================================");
  console.log("  SEEDING SENIOR MANAGEMENT STAGING ENVIRONMENT & COMPLETE QA WORKFLOWS");
  console.log("=========================================================================\n");

  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Ensure Primary Tenant: Noble Art & Craft House
    const compRes = await client.query(`
      INSERT INTO companies (code, name, domain, watermark_text, storage_allocation_mb, status, settings)
      VALUES (
        'NOBLE_CRAFTS', 
        'Noble Art & Craft House', 
        'noblecrafts.com', 
        'CONFIDENTIAL — NOBLE QA AUDIT', 
        10000, 
        'active', 
        '{"industry": "Luxury Handcrafted Furniture", "tier": "Enterprise"}'
      )
      ON CONFLICT (code) DO UPDATE SET 
        name = EXCLUDED.name,
        watermark_text = EXCLUDED.watermark_text,
        status = 'active'
      RETURNING id;
    `);
    const tenantId = compRes.rows[0].id;
    console.log(`  ✓ Tenant: Noble Art & Craft House (${tenantId})`);

    // 2. Hash Credentials
    const execPasswordHash = await hashPassword("SeniorMgmt2026!");
    const defaultPasswordHash = await hashPassword("Password123!");
    const superAdminPasswordHash = await hashPassword("SuperAdmin2026!");

    // 3. Senior Management Tester (Role: QA_MANAGER with Full Review & Approval Authority)
    const execUserRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('senior.mgmt@noblecrafts.com', $1, 'Dr. Alistair Vance (Senior QA Director)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET 
        password_hash = EXCLUDED.password_hash,
        full_name = EXCLUDED.full_name,
        status = 'active'
      RETURNING id;
    `, [execPasswordHash]);
    const execUserId = execUserRes.rows[0].id;

    // Company Admin
    const adminUserRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('admin@noblecrafts.com', $1, 'Rajesh Sharma (Admin)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPasswordHash]);
    const adminUserId = adminUserRes.rows[0].id;

    // QA Inspector
    const inspUserRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('inspector@noblecrafts.com', $1, 'Amit Kumar (Line Inspector)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPasswordHash]);
    const inspUserId = inspUserRes.rows[0].id;

    // Super Admin
    const superAdminRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('superadmin@platform.internal', $1, 'Platform Super Admin', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [superAdminPasswordHash]);
    const superAdminId = superAdminRes.rows[0].id;

    // 4. Assign Tenant Memberships
    // Senior Management Tester -> QA_MANAGER (review, approve, disposition, export)
    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES ($1, $2, 'QA_MANAGER', 'active')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = 'QA_MANAGER', status = 'active';
    `, [tenantId, execUserId]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES ($1, $2, 'COMPANY_ADMIN', 'active')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = 'COMPANY_ADMIN', status = 'active';
    `, [tenantId, adminUserId]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES ($1, $2, 'QA_INSPECTOR', 'active')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = 'QA_INSPECTOR', status = 'active';
    `, [tenantId, inspUserId]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES ($1, $2, 'PLATFORM_SUPER_ADMIN', 'active')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = 'PLATFORM_SUPER_ADMIN', status = 'active';
    `, [tenantId, superAdminId]);

    console.log("  ✓ Provisioned Users & Tenant Memberships");

    // 5. Factory Floors & Departments
    const floor1Res = await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description, status)
      VALUES ($1, 'Main Joinery & Milling Hall', 'FL-01', 'Heavy milling, mortise & tenon joinery lines', 'active')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const floor1Id = floor1Res.rows[0].id;

    const floor2Res = await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description, status)
      VALUES ($1, 'Finishing, Polishing & Crating Wing', 'FL-02', 'Automated PU spray, hand French polishing, export crating', 'active')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const floor2Id = floor2Res.rows[0].id;

    await client.query(`
      INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
      VALUES 
        ($1, $2, 'Kiln Drying & Timber Preparation', 'DP-KLN', 'Moisture meter checks and rough dimensioning'),
        ($1, $2, 'CNC Precision Mortise Line', 'DP-CNC', '5-Axis CNC mortise and dowel drilling')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name, floor_id = EXCLUDED.floor_id;
    `, [tenantId, floor1Id]);

    await client.query(`
      INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
      VALUES 
        ($1, $2, 'Polyurethane Spray Booth 1', 'DP-PU1', 'Dust-free positive pressure spray booth'),
        ($1, $2, 'Pre-Dispatch Final QC Inspection', 'DP-FIN', 'Illuminated 1200-lux final inspection station')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name, floor_id = EXCLUDED.floor_id;
    `, [tenantId, floor2Id]);

    // 6. Product Categories & Products
    const cat1Res = await client.query(`
      INSERT INTO product_categories (tenant_id, name, code, description)
      VALUES ($1, 'Dining Tables & Benches', 'CAT-DINING', 'Solid hardwood dining furniture')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const cat1Id = cat1Res.rows[0].id;

    const cat2Res = await client.query(`
      INSERT INTO product_categories (tenant_id, name, code, description)
      VALUES ($1, 'Executive Seating', 'CAT-SEATING', 'Full-grain leather and hardwood chairs')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const cat2Id = cat2Res.rows[0].id;

    const prod1Res = await client.query(`
      INSERT INTO products (
        tenant_id, category_id, sku, name, description, material, finish, 
        length_mm, width_mm, height_mm, tolerance_mm, status
      ) VALUES (
        $1, $2, 'TBL-TEAK-2026', 'Solid Teak 10-Seater Dining Table', 
        'Live-edge matched plantation teak with hand-mortised legs', 'Grade-A Plantation Teak', 
        'Matte Polyurethane', 2800, 1100, 760, 2.0, 'active'
      )
      ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name, tolerance_mm = EXCLUDED.tolerance_mm
      RETURNING id;
    `, [tenantId, cat1Id]);
    const prod1Id = prod1Res.rows[0].id;

    const prod2Res = await client.query(`
      INSERT INTO products (
        tenant_id, category_id, sku, name, description, material, finish, 
        length_mm, width_mm, height_mm, tolerance_mm, status
      ) VALUES (
        $1, $2, 'ARM-CHST-101', 'Chesterfield Tufted Armchair', 
        'Kiln-dried beech frame with hand-tufted English saddle leather', 'Kiln-Dried Beech & Leather', 
        'Antiqued Walnut Wax', 950, 900, 850, 1.5, 'active'
      )
      ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name, tolerance_mm = EXCLUDED.tolerance_mm
      RETURNING id;
    `, [tenantId, cat2Id]);
    const prod2Id = prod2Res.rows[0].id;

    // 7. Product CAD Drawings
    const dwg1Res = await client.query(`
      INSERT INTO product_drawings (
        tenant_id, product_id, drawing_number, title, version, is_current,
        file_url, file_name, file_size_bytes, mime_type, sha256_checksum
      ) VALUES (
        $1, $2, 'DWG-TBL-2026', 'Dining Table Master Joinery & Leg Tolerances', 'v1.0', true,
        '/drawings/dwg-tbl-2026.png', 'dwg-tbl-2026.png', 245760, 'image/png',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      )
      ON CONFLICT (tenant_id, product_id, version) DO UPDATE SET is_current = true
      RETURNING id;
    `, [tenantId, prod1Id]);
    const dwg1Id = dwg1Res.rows[0].id;

    const dwg2Res = await client.query(`
      INSERT INTO product_drawings (
        tenant_id, product_id, drawing_number, title, version, is_current,
        file_url, file_name, file_size_bytes, mime_type, sha256_checksum
      ) VALUES (
        $1, $2, 'DWG-ARM-101', 'Chesterfield Mortise & Tenon Frame Drawing', 'v1.0', true,
        '/drawings/dwg-arm-101.png', 'dwg-arm-101.png', 184320, 'image/png',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      )
      ON CONFLICT (tenant_id, product_id, version) DO UPDATE SET is_current = true
      RETURNING id;
    `, [tenantId, prod2Id]);
    const dwg2Id = dwg2Res.rows[0].id;

    console.log("  ✓ Seeded Master Products & CAD Drawings");

    // 8. Customers & Production Orders
    const cust1Res = await client.query(`
      INSERT INTO customers (tenant_id, code, name, contact_email, phone)
      VALUES ($1, 'CUST-METRO', 'Metro Living UK Ltd', 'procurement@metroliving.co.uk', '+44 20 7946 0912')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const cust1Id = cust1Res.rows[0].id;

    const cust2Res = await client.query(`
      INSERT INTO customers (tenant_id, code, name, contact_email, phone)
      VALUES ($1, 'CUST-ARTISAN', 'Artisan Hospitality Berlin', 'orders@artisangmbh.de', '+49 30 123456')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenantId]);
    const cust2Id = cust2Res.rows[0].id;

    // Order 1 (Metro Living - In Production)
    const ord1Res = await client.query(`
      INSERT INTO production_orders (
        tenant_id, customer_id, order_number, order_date, target_dispatch_date, priority, status, notes
      ) VALUES (
        $1, $2, 'PO-2026-901', CURRENT_DATE - INTERVAL '14 days', CURRENT_DATE + INTERVAL '10 days',
        'urgent', 'in_production', 'Export order for flagship hotel dining room'
      )
      ON CONFLICT (tenant_id, order_number) DO UPDATE SET status = EXCLUDED.status
      RETURNING id;
    `, [tenantId, cust1Id]);
    const ord1Id = ord1Res.rows[0].id;

    // Clean up existing items on this demo order to ensure idempotency
    if (process.env.QA_CI_FRESH_DATABASE !== "true") await client.query(`DELETE FROM production_order_items WHERE order_id = $1`, [ord1Id]);
    const item1Res = await client.query(`
      INSERT INTO production_order_items (
        tenant_id, order_id, product_id, ordered_quantity, batch_number, status
      ) VALUES (
        $1, $2, $3, 100, 'BATCH-2026-T1', 'in_production'
      )
      RETURNING id;
    `, [tenantId, ord1Id, prod1Id]);
    const item1Id = item1Res.rows[0].id;

    // Order 2 (Artisan Hospitality - Pending Inline QC)
    const ord2Res = await client.query(`
      INSERT INTO production_orders (
        tenant_id, customer_id, order_number, order_date, target_dispatch_date, priority, status, notes
      ) VALUES (
        $1, $2, 'PO-2026-902', CURRENT_DATE - INTERVAL '3 days', CURRENT_DATE + INTERVAL '25 days',
        'rush', 'pending_inline_qc', 'Executive armchairs for Munich boutique suites'
      )
      ON CONFLICT (tenant_id, order_number) DO UPDATE SET status = EXCLUDED.status
      RETURNING id;
    `, [tenantId, cust2Id]);
    const ord2Id = ord2Res.rows[0].id;

    if (process.env.QA_CI_FRESH_DATABASE !== "true") await client.query(`DELETE FROM production_order_items WHERE order_id = $1`, [ord2Id]);
    const item2Res = await client.query(`
      INSERT INTO production_order_items (
        tenant_id, order_id, product_id, ordered_quantity, batch_number, status
      ) VALUES (
        $1, $2, $3, 50, 'BATCH-2026-A2', 'pending_inline_qc'
      )
      RETURNING id;
    `, [tenantId, ord2Id, prod2Id]);
    const item2Id = item2Res.rows[0].id;

    console.log("  ✓ Seeded Customers & Production Orders");

    // 9. Configurable Sampling Rules & Polishing Sequences
    await client.query(`
      INSERT INTO qc_sampling_rules (
        tenant_id, name, stage, rule_type, fixed_quantity, is_default, description
      ) VALUES 
        ($1, 'ISO 2859-1 Fixed Lot Inspection (20 units)', 'midline', 'fixed_quantity', 20, true, 'Sample 20 units randomly across midline production'),
        ($1, '100% Comprehensive Dimension Inspection', 'final', 'percentage', null, false, '100% audit of all finished furniture prior to crating')
      ON CONFLICT DO NOTHING;
    `, [tenantId]);

    await client.query(`
      INSERT INTO qc_polishing_sequences (
        tenant_id, product_id, step_number, step_name, process_type, grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
      ) VALUES 
        ($1, $2, 1, 'Coarse Timber Smoothing', 'sanding', '180 Grit Aluminum Oxide', 0, 'Zero visible plane chatter marks', true),
        ($1, $2, 2, 'Polyurethane Sanding Sealer', 'sealing', '2K PU Sealer', 4.0, 'Uniform film thickness without pinholing', true),
        ($1, $2, 3, 'High-Gloss Topcoat Buffing', 'polishing', 'Compound 3000 Grit', 12.0, 'Gloss measurement 85-90 GU across all surfaces', true)
      ON CONFLICT (tenant_id, product_id, step_number) DO UPDATE SET step_name = EXCLUDED.step_name;
    `, [tenantId, prod1Id]);

    // 10. Multi-Stage QC Inspections covering ALL 6 stages
    // -------------------------------------------------------------
    // STAGE 1: RAW MATERIAL QC (Approved receiving verification)
    // -------------------------------------------------------------
    const rawInspRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'raw_material', $2, $3, $4, $5, $6,
        $7, 'QC-RAW-2026-0001', 'approved', 25, 25,
        0, 0, 'Plantation Teak lumber receiving inspection: Moisture content 8.2%, grain density verified.',
        CURRENT_TIMESTAMP - INTERVAL '10 days', CURRENT_TIMESTAMP - INTERVAL '10 days'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved'
      RETURNING id;
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor1Id, inspUserId]);
    const rawInspId = rawInspRes.rows[0].id;

    // -------------------------------------------------------------
    // STAGE 2: COMPONENT QC (Under Review - Has Defect requiring Senior Review!)
    // -------------------------------------------------------------
    const cmpInspRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'component', $2, $3, $4, $5, $6,
        $7, 'QC-CMP-2026-0001', 'under_review', 20, 18,
        2, 0, 'Leg and apron mortise components: 2 pieces flagged with mortise depth variance.',
        CURRENT_TIMESTAMP - INTERVAL '5 days', CURRENT_TIMESTAMP - INTERVAL '1 day'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'under_review'
      RETURNING id;
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor1Id, inspUserId]);
    const cmpInspId = cmpInspRes.rows[0].id;

    // Defect on Component QC (with CAD coordinates)
    if (process.env.QA_CI_FRESH_DATABASE !== "true") await client.query(`DELETE FROM qc_defects WHERE inspection_id = $1`, [cmpInspId]);
    const def1Res = await client.query(`
      INSERT INTO qc_defects (
        tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
        description, action_recommended, cad_x, cad_y
      ) VALUES (
        $1, $2, 3, 'DEF-MRT-01', 'dimensional', 'major',
        'Mortise pocket depth 2.3mm deeper than blueprint limit (CAD target: 50.0 ± 0.5mm, found 52.3mm)',
        'rework', 185.50, 92.25
      )
      RETURNING id;
    `, [tenantId, cmpInspId]);
    const def1Id = def1Res.rows[0].id;

    // -------------------------------------------------------------
    // STAGE 3: ASSEMBLED WHITE GOODS QC (Approved carcass inspection)
    // -------------------------------------------------------------
    await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'white_goods', $2, $3, $4, $5, $6,
        $7, 'QC-WHG-2026-0001', 'approved', 15, 15,
        0, 0, 'Unfinished assembled dining table frame squareness verified across diagonals (diagonal delta < 0.8mm).',
        CURRENT_TIMESTAMP - INTERVAL '3 days', CURRENT_TIMESTAMP - INTERVAL '3 days'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved';
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor1Id, inspUserId]);

    // -------------------------------------------------------------
    // STAGE 4: INLINE QC (First-5 Piece Clearance Gate Passed)
    // -------------------------------------------------------------
    await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'inline', $2, $3, $4, $5, $6,
        $7, 'QC-INL-2026-0001', 'approved', 5, 5,
        0, 0, 'First-5 pieces protocol: All 5 initial production pieces passed dimensional tolerances. Line advanced to full run.',
        CURRENT_TIMESTAMP - INTERVAL '2 days', CURRENT_TIMESTAMP - INTERVAL '2 days'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved';
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor1Id, inspUserId]);

    // -------------------------------------------------------------
    // STAGE 5: MIDLINE / POLISHING QC (In Progress)
    // -------------------------------------------------------------
    await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'midline', $2, $3, $4, $5, $6,
        $7, 'QC-MID-2026-0001', 'in_progress', 30, 29,
        1, 0, 'Midline lacquer spray audit: 29 pieces passed gloss spec. 1 piece flagged with dust inclusion.',
        CURRENT_TIMESTAMP - INTERVAL '1 day', CURRENT_TIMESTAMP
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'in_progress';
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor2Id, inspUserId]);

    // -------------------------------------------------------------
    // STAGE 6A: APPROVED FINAL QC (Batch 1 - Dispatched)
    // -------------------------------------------------------------
    const finApprovedRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'final', $2, $3, $4, $5, $6,
        $7, 'QC-FIN-2026-0000', 'approved', 25, 25,
        0, 0, 'Initial production batch of 25 dining tables: Packaging, hardware, and non-repudiation photo audit approved.',
        CURRENT_TIMESTAMP - INTERVAL '2 days', CURRENT_TIMESTAMP - INTERVAL '2 days'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved'
      RETURNING id;
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor2Id, inspUserId]);
    const finApprovedId = finApprovedRes.rows[0].id;

    // -------------------------------------------------------------
    // STAGE 6B: FINAL QC PENDING REVIEW (Batch 2 - Ready for Senior Signoff!)
    // -------------------------------------------------------------
    const finInspRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'final', $2, $3, $4, $5, $6,
        $7, 'QC-FIN-2026-0001', 'under_review', 30, 28,
        2, 0, 'Final comprehensive audit: Packaging, hardware packs, and non-repudiation photos completed. Awaiting QA Manager final clearance.',
        CURRENT_TIMESTAMP - INTERVAL '6 hours', CURRENT_TIMESTAMP
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'under_review'
      RETURNING id;
    `, [tenantId, ord1Id, item1Id, prod1Id, dwg1Id, floor2Id, inspUserId]);
    const finInspId = finInspRes.rows[0].id;

    // 11. Defect on Final QC
    if (process.env.QA_CI_FRESH_DATABASE !== "true") await client.query(`DELETE FROM qc_defects WHERE inspection_id = $1`, [finInspId]);
    await client.query(`
      INSERT INTO qc_defects (
        tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
        description, action_recommended, cad_x, cad_y
      ) VALUES (
        $1, $2, 14, 'DEF-FIN-02', 'cosmetic', 'minor',
        'Topcoat buffing swirl near north edge bevel (CAD x: 240.0, y: 110.0)',
        'rework', 240.0, 110.0
      );
    `, [tenantId, finInspId]);

    // 12. Rework Order Linked to Defect
    await client.query(`
      INSERT INTO rework_orders (
        tenant_id, rework_number, original_inspection_id, defect_id, order_id, order_item_id, product_id,
        piece_number, defect_category, defect_description, affected_quantity, severity,
        assigned_to_user_id, assigned_date, target_completion_date, rework_status, rework_notes
      ) VALUES (
        $1, 'RWK-2026-0001', $2, $3, $4, $5, $6,
        3, 'dimensional', 'Mortise pocket depth variance on leg mortise', 2, 'major',
        $7, CURRENT_TIMESTAMP - INTERVAL '2 days', CURRENT_DATE + INTERVAL '2 days', 'in_progress',
        'Shim mortise pocket with kiln-dried teak veneer and re-mill to exactly 50.0mm'
      )
      ON CONFLICT (tenant_id, rework_number) DO UPDATE SET rework_status = EXCLUDED.rework_status;
    `, [tenantId, cmpInspId, def1Id, ord1Id, item1Id, prod1Id, inspUserId]);

    // 13. Rejection / Scrap Record for Senior Management Disposition
    await client.query(`
      INSERT INTO qc_rejections (
        tenant_id, inspection_id, order_id, order_item_id, product_id, rejection_number, quantity, reason, severity,
        disposition_status, disposition_notes, created_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'REJ-2026-0001', 1, 'Deep sapwood split discovered post-cutting', 'critical',
        'pending_disposition', 'Awaiting Senior QA Manager review: scrap vs downgrade to workshop staging',
        CURRENT_TIMESTAMP - INTERVAL '1 day'
      )
      ON CONFLICT (tenant_id, rejection_number) DO UPDATE SET disposition_status = 'pending_disposition';
    `, [tenantId, rawInspId, ord1Id, item1Id, prod1Id]);

    // 14. Dispatch Clearance & Partial Shipment
    const clrRes = await client.query(`
      INSERT INTO qc_dispatch_clearances (
        tenant_id, order_id, order_item_id, product_id, inspection_id, clearance_number,
        cleared_quantity, dispatched_quantity, approved_by, status, notes
      ) VALUES (
        $1, $2, $3, $4, $5, 'DSP-2026-0001',
        25, 10, $6, 'partially_dispatched', 'Initial batch of 25 dining tables cleared for air freight dispatch to London'
      )
      ON CONFLICT (tenant_id, clearance_number) DO UPDATE SET status = 'partially_dispatched'
      RETURNING id;
    `, [tenantId, ord1Id, item1Id, prod1Id, finApprovedId, execUserId]);
    const clrId = clrRes.rows[0].id;

    await client.query(`
      INSERT INTO qc_dispatch_shipments (
        tenant_id, clearance_id, shipment_number, quantity_shipped,
        carrier_name, waybill_or_tracking, dispatched_by
      ) VALUES (
        $1, $2, 'SHP-2026-0001', 10,
        'DHL Express Freight Global', 'DHL-QA-992810', $3
      )
      ON CONFLICT (tenant_id, shipment_number) DO NOTHING;
    `, [tenantId, clrId, execUserId]);

    await client.query("COMMIT;");

    console.log("\n=========================================================================");
    console.log("  SENIOR MANAGEMENT STAGING ENVIRONMENT SEEDED SUCCESSFULLY!");
    console.log("=========================================================================\n");
    console.log("Test Login Accounts:");
    console.log("  1. SENIOR MANAGEMENT TESTER (Recommended):");
    console.log("     Email:    senior.mgmt@noblecrafts.com");
    console.log("     Password: SeniorMgmt2026!");
    console.log("     Role:     QA_MANAGER (Review, Approve, Reject, Rework, Reports)");
    console.log("\n  2. COMPANY ADMINISTRATOR:");
    console.log("     Email:    admin@noblecrafts.com");
    console.log("     Password: Password123!");
    console.log("     Role:     COMPANY_ADMIN (Master data, Floors, Users, Settings)");
    console.log("\n  3. QA LINE INSPECTOR:");
    console.log("     Email:    inspector@noblecrafts.com");
    console.log("     Password: Password123!");
    console.log("     Role:     QA_INSPECTOR (First-5, Camera photos, Measurement logging)");
    console.log("\nSeeded Data Highlights:");
    console.log("  • Tenant:             Noble Art & Craft House");
    console.log("  • Manufacturing QC:   All 6 Stages seeded (Raw Material, Component, White Goods, Inline, Midline, Final)");
    console.log("  • Pending Approvals:  QC-CMP-2026-0001 & QC-FIN-2026-0001 ready for senior review");
    console.log("  • CAD Defects:        DEF-MRT-01 with coordinate pinpointing (185.5, 92.25)");
    console.log("  • Rework In-Progress: RWK-2026-0001 (Joinery pocket correction)");
    console.log("  • Pending Rejection:  REJ-2026-0001 (Awaiting scrap/downgrade disposition)");
    console.log("  • Dispatch Clearance: DSP-2026-0001 (10 shipped, 15 units remaining)");
    console.log("=========================================================================\n");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Staging seed error:", err);
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1] && process.argv[1].includes("seed_senior_staging")) {
  seedSeniorStaging().then(() => process.exit(0)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
