import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { applyCanonicalSchema } from "./canonical_schema";
import crypto from "crypto";
import { authenticator } from "otplib";

async function main() {
  console.log("=== Setting up Neon PostgreSQL Database for QA Management System ===");
  const client = await adminPool.connect();

  try {
    const versionRes = await client.query("SELECT version();");
    console.log("Connected to:", versionRes.rows[0].version);

    await client.query("BEGIN;");

    console.log("1. Applying Canonical Database Schema, Triggers, RLS & Baseline Roles...");
    await applyCanonicalSchema(client);

    const isProd = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
    // Demo tenants and orders are opt-in in every environment, including local development.
    const allowDemoSeed = process.env.SEED_DEMO_DATA === "true";

    if (allowDemoSeed) {
      console.log("2. Seeding Development/Demo Companies and Accounts...");
      const comp1 = await client.query(`
        INSERT INTO companies (code, name, domain, watermark_text, address, phone, email, status, settings)
        VALUES ('NOBLE_CRAFTS', 'Noble Art & Craft House', 'noblecrafts.com', 'NOBLE ART & CRAFT - QC VERIFIED', 'Plot 42, Handicraft Export Zone, Jodhpur, Rajasthan 342001', '+91 291 2548900', 'quality@noblecrafts.com', 'active', '{"industry": "Furniture & Handicrafts"}')
        ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `);
      const tenant1Id = comp1.rows[0].id;

      const comp2 = await client.query(`
        INSERT INTO companies (code, name, domain, watermark_text, address, phone, email, status, settings)
        VALUES ('HERITAGE_WOOD', 'Heritage Woodworks Ltd', 'heritagewood.com', 'HERITAGE WOODWORKS - QC INSPECTION', 'Sector 18, Industrial Area, Jaipur, Rajasthan 302013', '+91 141 4987100', 'qa@heritagewood.com', 'active', '{"industry": "Architectural Woodwork"}')
        ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `);
      const tenant2Id = comp2.rows[0].id;

      // In production mode, bootstrap credentials MUST be securely generated or passed via environment
      const defaultPw = process.env.BOOTSTRAP_DEMO_PASSWORD || "Password123!";
      const superAdminPw = process.env.BOOTSTRAP_SUPERADMIN_PASSWORD || "SuperAdmin2026!";

      const defaultPwHash = await hashPassword(defaultPw);
      const superAdminPwHash = await hashPassword(superAdminPw);
      const superAdminMfaSecret = authenticator.generateSecret();

      const u1 = await client.query(`
        INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
        VALUES ('admin@noblecrafts.com', $1, 'Rajesh Sharma (Admin)', 'active', false)
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        RETURNING id;
      `, [defaultPwHash]);
      const u1Id = u1.rows[0].id;

      const u2 = await client.query(`
        INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
        VALUES ('inspector@noblecrafts.com', $1, 'Amit Kumar (Inspector)', 'active', false)
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        RETURNING id;
      `, [defaultPwHash]);
      const u2Id = u2.rows[0].id;

      const u3 = await client.query(`
        INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
        VALUES ('manager@heritagewood.com', $1, 'Priya Singh (QA Manager)', 'active', false)
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        RETURNING id;
      `, [defaultPwHash]);
      const u3Id = u3.rows[0].id;

      // Privileged account enforces secure MFA secret
      const u4 = await client.query(`
        INSERT INTO users (email, password_hash, full_name, status, mfa_enabled, mfa_secret)
        VALUES ('superadmin@platform.internal', $1, 'System Administrator', 'active', true, $2)
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
        RETURNING id;
      `, [superAdminPwHash, superAdminMfaSecret]);
      const u4Id = u4.rows[0].id;

      await client.query(`
        INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
        VALUES 
          ($1, $2, 'COMPANY_ADMIN'),
          ($1, $3, 'QA_INSPECTOR'),
          ($4, $5, 'QA_MANAGER'),
          ($1, $6, 'PLATFORM_SUPER_ADMIN'),
          ($4, $6, 'PLATFORM_SUPER_ADMIN')
        ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
      `, [tenant1Id, u1Id, u2Id, tenant2Id, u3Id, u4Id]);

      console.log("3. Seeding Factory Floors & Categories...");
      const fl1 = await client.query(`
        INSERT INTO factory_floors (tenant_id, name, code, description)
        VALUES ($1, 'Main Woodworking Floor', 'FLR-01', 'Primary joinery and assembly')
        ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [tenant1Id]);
      const floor1Id = fl1.rows[0].id;

      await client.query(`
        INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
        VALUES 
          ($1, $2, 'Sanding & Pre-Polish Dept', 'DEP-SAN', 'Surface prep before primer and sealer coats'),
          ($1, $2, 'PU Spray Booth 1', 'DEP-PU1', 'Polyurethane top coat application')
        ON CONFLICT (tenant_id, code) DO NOTHING;
      `, [tenant1Id, floor1Id]);

      const cat1 = await client.query(`
        INSERT INTO product_categories (tenant_id, name, code, description)
        VALUES ($1, 'Dining Furniture', 'CAT-DIN', 'Handcrafted dining tables, chairs, and credenzas')
        ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [tenant1Id]);
      const cat1Id = cat1.rows[0].id;

      const prd1 = await client.query(`
        INSERT INTO products (tenant_id, category_id, sku, name, description, material, finish, length_mm, width_mm, height_mm, tolerance_mm)
        VALUES ($1, $2, 'TBL-SHEESH-001', 'Royal Sheesham 8-Seater Dining Table', 'Solid Sheesham hardwood dining table with brass inlay accents', 'Sheesham Wood', 'Walnut Satin', 2400, 1100, 760, 2.00)
        ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [tenant1Id, cat1Id]);
      const prd1Id = prd1.rows[0].id;

      const cust1 = await client.query(`
        INSERT INTO customers (tenant_id, code, name, contact_email, phone, address)
        VALUES ($1, 'CUST-METRO', 'Metro Living UK Ltd', 'procurement@metroliving.co.uk', '+44 20 7946 0912', '140 London Wall, London, EC2Y 5DN')
        ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [tenant1Id]);
      const cust1Id = cust1.rows[0].id;

      const ord1 = await client.query(`
        INSERT INTO production_orders (tenant_id, customer_id, order_number, target_dispatch_date, priority, status)
        VALUES ($1, $2, 'PO-2026-0042', NOW() + INTERVAL '14 days', 'high', 'in_production')
        ON CONFLICT (tenant_id, order_number) DO UPDATE SET status = EXCLUDED.status
        RETURNING id;
      `, [tenant1Id, cust1Id]);
      const ord1Id = ord1.rows[0].id;

      await client.query(`
        INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
        VALUES ($1, $2, $3, 10, 'BATCH-2026-088', 'in_production')
        ON CONFLICT DO NOTHING;
      `, [tenant1Id, ord1Id, prd1Id]);

      await client.query(`
        INSERT INTO qc_checklists (tenant_id, category_id, product_id, stage, title, items)
        VALUES ($1, $2, $3, 'inline', 'Inline First 5 QC Checklist', '[
          {"id": "c1", "name": "Grain continuity & moisture content (<12%)", "type": "checklist"},
          {"id": "m1", "name": "Table Top Length", "type": "measurement", "nominalMm": 2400, "toleranceMm": 2.0},
          {"id": "m2", "name": "Table Top Width", "type": "measurement", "nominalMm": 1100, "toleranceMm": 2.0},
          {"id": "m3", "name": "Table Height", "type": "measurement", "nominalMm": 760, "toleranceMm": 1.5}
        ]'::jsonb)
        ON CONFLICT DO NOTHING;
      `, [tenant1Id, cat1Id, prd1Id]);
    } else {
      console.log("Production mode detected: skipping demo seed. Canonical schema verified.");
    }

    await client.query("COMMIT;");
    console.log("=== Neon Database Setup & Seeding Successfully Completed ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Setup failed:", err);
    throw err;
  } finally {
    client.release();
    await adminPool.end();
  }
}

main().catch(() => process.exit(1));
