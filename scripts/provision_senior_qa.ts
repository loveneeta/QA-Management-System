import pg from "pg";
import { hashPassword } from "../src/lib/auth/password";

const { Pool } = pg;

const adminUrl =
  process.env.DATABASE_URL_UNPOOLED ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_ADMIN_URL ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  "postgresql://qa_admin:qa_admin_local_pw_2026@127.0.0.1:5434/qa_management";

const isNeon = adminUrl.includes("neon.tech") || adminUrl.includes("sslmode=require");

const pool = new Pool({
  connectionString: adminUrl,
  ...(isNeon ? { ssl: { rejectUnauthorized: false } } : {}),
});

export async function provisionSeniorQAAccount() {
  if (process.env.QA_CI_FRESH_DATABASE === "true" && process.env.CI !== "true") {
    throw new Error("Fresh CI fixture mode is only available in CI.");
  }
  console.log("\n=========================================================================");
  console.log("  PHASE 2 & 3: PROVISIONING SENIOR QA MANAGER & SAFE LIVE UAT ENVIRONMENT");
  console.log("=========================================================================\n");

  const email = (process.env.SENIOR_QA_EMAIL || "senior.qa@noblecrafts.com").trim().toLowerCase();
  const rawPassword = process.env.SENIOR_QA_PASSWORD || "SeniorQA2026!";
  const fullName = "Dr. Alistair Vance (Senior QA Director)";

  const client = await pool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Hash password with OWASP-compliant Argon2id
    const passwordHash = await hashPassword(rawPassword);

    // 2. Provision or update Senior QA Director User
    const userRes = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ($1, $2, $3, 'active', false)
      ON CONFLICT (email) DO UPDATE
      SET password_hash = EXCLUDED.password_hash,
          full_name = EXCLUDED.full_name,
          status = 'active',
          updated_at = NOW()
      RETURNING id, email, full_name;
    `, [email, passwordHash, fullName]);
    const seniorUserId = userRes.rows[0].id;
    console.log(`  ✓ Provisioned User: ${fullName} (${email}) [ID: ${seniorUserId}]`);

    // 3. Provision Dedicated UAT Tenant (Noble Art & Craft — UAT Simulation Lab)
    const uatTenantRes = await client.query(`
      INSERT INTO companies (
        code, name, domain, watermark_text, address, phone, email, storage_allocation_mb, status, settings
      ) VALUES (
        'NOBLE_UAT',
        'Noble Art & Craft — UAT Simulation Lab',
        'uat.noblecrafts.com',
        'UAT SIMULATION ONLY — NO COMMERCIAL VALUE',
        'Plot 42, Export SEZ — UAT Virtual Cell, Rajasthan, India',
        '+91 141 555 0199',
        'uat.qa@noblecrafts.com',
        5120,
        'active',
        '{"is_uat": true, "environment": "UAT Simulation Lab", "safe_mode": true}'::jsonb
      )
      ON CONFLICT (code) DO UPDATE
      SET name = EXCLUDED.name,
          watermark_text = EXCLUDED.watermark_text,
          settings = EXCLUDED.settings,
          status = 'active',
          updated_at = NOW()
      RETURNING id, name, code;
    `);
    const uatTenantId = uatTenantRes.rows[0].id;
    console.log(`  ✓ Provisioned UAT Isolation Tenant: ${uatTenantRes.rows[0].name} [ID: ${uatTenantId}]`);

    // 4. Link Senior QA Director to UAT Tenant with QA_MANAGER role
    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
      VALUES ($1, $2, 'QA_MANAGER', 'active')
      ON CONFLICT (tenant_id, user_id) DO UPDATE
      SET role_id = 'QA_MANAGER',
          status = 'active',
          updated_at = NOW();
    `, [uatTenantId, seniorUserId]);
    console.log("  ✓ Assigned Role: QA_MANAGER on UAT Simulation Lab");

    // 5. Also link to Commercial Tenant (if exists) for read/review audit capabilities
    const commTenantRes = await client.query(`
      SELECT id, name FROM companies WHERE code = 'NOBLE_CRAFTS' OR code = 'NOBLE' LIMIT 1;
    `);
    if (commTenantRes.rowCount && commTenantRes.rowCount > 0) {
      const commTenantId = commTenantRes.rows[0].id;
      await client.query(`
        INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
        VALUES ($1, $2, 'QA_MANAGER', 'active')
        ON CONFLICT (tenant_id, user_id) DO UPDATE
        SET role_id = 'QA_MANAGER',
            status = 'active',
            updated_at = NOW();
      `, [commTenantId, seniorUserId]);
      console.log(`  ✓ Linked Commercial Tenant: ${commTenantRes.rows[0].name} (Review/Audit Access)`);
    }

    // -------------------------------------------------------------
    // PHASE 3: SEED SAFE UAT ISOLATED DATA (Zero Commercial Impact)
    // -------------------------------------------------------------
    // Factory Floors in UAT Tenant
    const floorRes = await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description, status)
      VALUES ($1, 'UAT Virtual Assembly & QC Lab', 'FL-UAT-01', 'Isolated testing cell for senior manager verification', 'active')
      ON CONFLICT (tenant_id, code) DO UPDATE SET status = 'active'
      RETURNING id;
    `, [uatTenantId]);
    const uatFloorId = floorRes.rows[0].id;

    await client.query(`
      INSERT INTO factory_departments (tenant_id, floor_id, name, code, description, status)
      VALUES ($1, $2, 'UAT Precision Inspection Station', 'DEP-UAT-01', 'Dimensional verification and camera testing', 'active')
      ON CONFLICT (tenant_id, code) DO UPDATE SET status = 'active';
    `, [uatTenantId, uatFloorId]);

    // UAT Master Product
    const prodRes = await client.query(`
      INSERT INTO products (
        tenant_id, sku, name, description, material, finish,
        length_mm, width_mm, height_mm, tolerance_mm, status
      ) VALUES (
        $1, 'TBL-UAT-2026', 'UAT Royal Teak Dining Table (2000x1000mm)',
        'Controlled test piece for senior QA manager workflow validation',
        'Solid Teak Wood (Grade A)', 'Natural Matte Polyurethane',
        2000.00, 1000.00, 760.00, 2.00, 'active'
      )
      ON CONFLICT (tenant_id, sku) DO UPDATE SET status = 'active'
      RETURNING id;
    `, [uatTenantId]);
    const uatProdId = prodRes.rows[0].id;

    // CAD Drawing for UAT Product
    const dwgRes = await client.query(`
      INSERT INTO product_drawings (
        tenant_id, product_id, drawing_number, title, version,
        file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current, metadata
      ) VALUES (
        $1, $2, 'DWG-TBL-UAT-2026', 'UAT CAD Blueprint - Royal Dining Table', 'v1.0',
        '/cad/dwg-tbl-uat-2026.pdf', 'dwg-tbl-uat-2026.pdf', 1048576, 'application/pdf',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', true,
        '{"scale": "1:20", "units": "mm", "projection": "first_angle", "is_uat": true}'::jsonb
      )
      ON CONFLICT (tenant_id, product_id, version) DO UPDATE SET is_current = true
      RETURNING id;
    `, [uatTenantId, uatProdId]);
    const uatDwgId = dwgRes.rows[0].id;

    // UAT Customer & Controlled Test Order
    const custRes = await client.query(`
      INSERT INTO customers (tenant_id, code, name, contact_email, phone, status)
      VALUES ($1, 'CUST-UAT-01', 'Metro Living UK Ltd (UAT Simulation)', 'uat.buyer@metroliving.co.uk', '+44 20 7946 0991', 'active')
      ON CONFLICT (tenant_id, code) DO UPDATE SET status = 'active'
      RETURNING id;
    `, [uatTenantId]);
    const uatCustId = custRes.rows[0].id;

    const ordRes = await client.query(`
      INSERT INTO production_orders (
        tenant_id, customer_id, order_number, order_date, target_dispatch_date, priority, status, notes
      ) VALUES (
        $1, $2, 'UAT-PO-2026-901', CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days', 'standard', 'in_production',
        'UAT Simulation Order — Strictly isolated from genuine warehouse stock and logistics'
      )
      ON CONFLICT (tenant_id, order_number) DO UPDATE SET status = 'in_production'
      RETURNING id;
    `, [uatTenantId, uatCustId]);
    const uatOrdId = ordRes.rows[0].id;

    let uatItemId: string;
    const existingItem = await client.query(`
      SELECT id FROM production_order_items WHERE order_id = $1 AND product_id = $2 LIMIT 1;
    `, [uatOrdId, uatProdId]);

    if (existingItem.rowCount && existingItem.rowCount > 0) {
      uatItemId = existingItem.rows[0].id;
    } else {
      const itemRes = await client.query(`
        INSERT INTO production_order_items (
          tenant_id, order_id, product_id, ordered_quantity, batch_number, status
        ) VALUES (
          $1, $2, $3, 50, 'BATCH-UAT-01', 'in_production'
        )
        RETURNING id;
      `, [uatTenantId, uatOrdId, uatProdId]);
      uatItemId = itemRes.rows[0].id;
    }

    // Multi-stage UAT Inspections
    // 1. Raw Material QC (Approved)
    await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'raw_material', $2, $3, $4, $5, $6,
        $7, 'UAT-QC-RAW-001', 'approved', 50, 48,
        0, 2, 'UAT Raw timber moisture content: 10.2% (Target: 8-12%). 2 planks rejected for heartwood splits.',
        NOW() - INTERVAL '3 days', NOW() - INTERVAL '3 days'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved';
    `, [uatTenantId, uatOrdId, uatItemId, uatProdId, uatDwgId, uatFloorId, seniorUserId]);

    // 2. Component QC (Pending Review - Ready for Senior Manager to Approve!)
    const cmpInspRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'component', $2, $3, $4, $5, $6,
        $7, 'UAT-QC-CMP-001', 'under_review', 50, 47,
        2, 1, 'UAT Component joinery verification: Tenons within tolerance. 2 leg mortises require shimming.',
        NOW() - INTERVAL '1 day', NOW()
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'under_review'
      RETURNING id;
    `, [uatTenantId, uatOrdId, uatItemId, uatProdId, uatDwgId, uatFloorId, seniorUserId]);
    const uatCmpInspId = cmpInspRes.rows[0].id;

    // Defect on Component QC with CAD coordinate pinpointing
    if (process.env.QA_CI_FRESH_DATABASE !== "true") await client.query(`DELETE FROM qc_defects WHERE inspection_id = $1`, [uatCmpInspId]);
    const defRes = await client.query(`
      INSERT INTO qc_defects (
        tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
        description, action_recommended, cad_x, cad_y
      ) VALUES (
        $1, $2, 3, 'DEF-UAT-MRT-01', 'dimensional', 'major',
        'Mortise pocket depth variance (52.4mm vs 50.0mm nominal at CAD x: 185.5, y: 92.25)',
        'rework', 185.50, 92.25
      )
      RETURNING id;
    `, [uatTenantId, uatCmpInspId]);
    const uatDefId = defRes.rows[0].id;

    // Rework Order Linked to Defect
    await client.query(`
      INSERT INTO rework_orders (
        tenant_id, rework_number, original_inspection_id, defect_id, order_id, order_item_id, product_id,
        piece_number, defect_category, defect_description, affected_quantity, severity,
        assigned_to_user_id, assigned_date, target_completion_date, rework_status, rework_notes
      ) VALUES (
        $1, 'UAT-RWK-001', $2, $3, $4, $5, $6,
        3, 'dimensional', 'Mortise pocket depth variance on leg joint', 2, 'major',
        $7, NOW() - INTERVAL '1 day', CURRENT_DATE + INTERVAL '2 days', 'in_progress',
        'Shim mortise pocket with kiln-dried teak veneer and re-mill to exactly 50.0mm'
      )
      ON CONFLICT (tenant_id, rework_number) DO UPDATE SET rework_status = 'in_progress';
    `, [uatTenantId, uatCmpInspId, uatDefId, uatOrdId, uatItemId, uatProdId, seniorUserId]);

    // Rejection Record (Awaiting Senior Manager Scrap/Downgrade Disposition)
    await client.query(`
      INSERT INTO qc_rejections (
        tenant_id, inspection_id, order_id, order_item_id, product_id, rejection_number, quantity, reason, severity,
        disposition_status, disposition_notes, created_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'UAT-REJ-001', 1, 'Deep internal sapwood knot failed ultrasonic structural density', 'critical',
        'pending_disposition', 'Awaiting Senior QA Manager scrap authorization',
        NOW() - INTERVAL '1 day'
      )
      ON CONFLICT (tenant_id, rejection_number) DO UPDATE SET disposition_status = 'pending_disposition';
    `, [uatTenantId, uatCmpInspId, uatOrdId, uatItemId, uatProdId]);

    // 3. Final QC Inspection (Approved) & Dispatch Clearance
    const finRes = await client.query(`
      INSERT INTO qc_inspections (
        tenant_id, stage, order_id, order_item_id, product_id, drawing_id, floor_id,
        inspector_id, inspection_number, status, inspected_quantity, accepted_quantity,
        rework_quantity, rejected_quantity, notes, created_at, updated_at
      ) VALUES (
        $1, 'final', $2, $3, $4, $5, $6,
        $7, 'UAT-QC-FIN-001', 'approved', 25, 25,
        0, 0, 'UAT Batch 1 Packaging & Hardware audit approved for test clearance',
        NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day'
      )
      ON CONFLICT (tenant_id, inspection_number) DO UPDATE SET status = 'approved'
      RETURNING id;
    `, [uatTenantId, uatOrdId, uatItemId, uatProdId, uatDwgId, uatFloorId, seniorUserId]);
    const uatFinId = finRes.rows[0].id;

    // Dispatch Clearance (Eligible via Approved Final QC inspection)
    const clrRes = await client.query(`
      INSERT INTO qc_dispatch_clearances (
        tenant_id, order_id, order_item_id, product_id, inspection_id, clearance_number,
        cleared_quantity, dispatched_quantity, approved_by, status, notes
      ) VALUES (
        $1, $2, $3, $4, $5, 'UAT-DSP-001',
        25, 10, $6, 'partially_dispatched', 'UAT Dispatch Clearance for 25 units'
      )
      ON CONFLICT (tenant_id, clearance_number) DO UPDATE SET status = 'partially_dispatched'
      RETURNING id;
    `, [uatTenantId, uatOrdId, uatItemId, uatProdId, uatFinId, seniorUserId]);
    const uatClrId = clrRes.rows[0].id;

    await client.query(`
      INSERT INTO qc_dispatch_shipments (
        tenant_id, clearance_id, shipment_number, quantity_shipped,
        carrier_name, waybill_or_tracking, dispatched_by
      ) VALUES (
        $1, $2, 'UAT-SHP-001', 10,
        'Simulated Global Freight Carrier', 'UAT-TRK-99001', $3
      )
      ON CONFLICT (tenant_id, shipment_number) DO NOTHING;
    `, [uatTenantId, uatClrId, seniorUserId]);

    // Initial Audit Entry for UAT Provisioning
    await client.query(`
      INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, changes)
      VALUES ($1, $2, 'UAT_ENVIRONMENT_PROVISIONED', 'tenant', $3, '{"provisionedBy": "Administrator", "environment": "UAT Simulation Lab"}'::jsonb);
    `, [uatTenantId, seniorUserId, String(uatTenantId)]);

    await client.query("COMMIT;");

    console.log("\n=========================================================================");
    console.log("  ✓ SENIOR QA MANAGER & UAT ISOLATION PROVISIONED SUCCESSFULLY!");
    console.log("=========================================================================\n");
    console.log("Credentials Summary:");
    console.log(`  • Email:       ${email}`);
    console.log(`  • Password:    ${rawPassword}`);
    console.log("  • Role:        QA_MANAGER");
    console.log(`  • UAT Tenant:  Noble Art & Craft — UAT Simulation Lab (${uatTenantId})`);
    console.log("  • Isolation:   Multi-Tenant RLS (PostgreSQL Engine Enforced)");
    console.log("=========================================================================\n");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Provisioning failure:", err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

provisionSeniorQAAccount()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
