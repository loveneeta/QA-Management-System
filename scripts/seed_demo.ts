import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";

async function seed() {
  console.log("=== Seeding Demo Environment for QA Management System ===");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Create Noble Art & Craft House
    const comp1 = await client.query(`
      INSERT INTO companies (code, name, domain, status, settings)
      VALUES ('NOBLE_CRAFTS', 'Noble Art & Craft House', 'noblecrafts.com', 'active', '{"industry": "Furniture & Handicrafts"}')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenant1Id = comp1.rows[0].id;

    // 2. Create Heritage Woodworks Ltd
    const comp2 = await client.query(`
      INSERT INTO companies (code, name, domain, status, settings)
      VALUES ('HERITAGE_WOOD', 'Heritage Woodworks Ltd', 'heritagewood.com', 'active', '{"industry": "Architectural Woodwork"}')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenant2Id = comp2.rows[0].id;

    // Default password hash
    const defaultPwHash = await hashPassword("Password123!");
    const superAdminPwHash = await hashPassword("SuperAdmin2026!");

    // 3. Create Users
    // User 1: Noble Company Admin
    const u1 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('admin@noblecrafts.com', $1, 'Rajesh Sharma (Admin)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u1Id = u1.rows[0].id;

    // User 2: Noble QA Inspector
    const u2 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('inspector@noblecrafts.com', $1, 'Amit Kumar (Inspector)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u2Id = u2.rows[0].id;

    // User 3: Heritage QA Manager
    const u3 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('manager@heritagewood.com', $1, 'Priya Singh (QA Manager)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u3Id = u3.rows[0].id;

    // User 4: Platform Super Admin
    const u4 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('superadmin@platform.internal', $1, 'System Administrator', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [superAdminPwHash]);
    const u4Id = u4.rows[0].id;

    // 4. Assign Memberships
    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES ($1, $2, 'COMPANY_ADMIN')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant1Id, u1Id]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES ($1, $2, 'QA_INSPECTOR')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant1Id, u2Id]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES ($1, $2, 'QA_MANAGER')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant2Id, u3Id]);

    // Super Admin assigned to both for tenant switching demonstration
    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES ($1, $2, 'PLATFORM_SUPER_ADMIN')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant1Id, u4Id]);

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES ($1, $2, 'PLATFORM_SUPER_ADMIN')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant2Id, u4Id]);

    // 5. Seed sample Factory Floors for Noble
    await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description)
      VALUES 
        ($1, 'Finishing & Lacquer Line', 'FL-01', 'High-gloss and PU spray booths'),
        ($1, 'Solid Wood Assembly Floor', 'AS-01', 'Mortise and tenon joinery lines')
      ON CONFLICT (tenant_id, code) DO NOTHING;
    `, [tenant1Id]);

    // 6. Seed sample Factory Floors for Heritage
    await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description)
      VALUES 
        ($1, 'Veneer & Marquetry Studio', 'VN-01', 'Hand-cut marquetry and pressing'),
        ($1, 'Carving & Detailing Workshop', 'CR-01', 'Hand-carved panel preparation')
      ON CONFLICT (tenant_id, code) DO NOTHING;
    `, [tenant2Id]);

    await client.query("COMMIT;");
    console.log("=== Demo Seed Complete ===");
    console.log("\nDemo Credentials:");
    console.log("1. Noble Admin:       admin@noblecrafts.com        / Password123!");
    console.log("2. Noble Inspector:   inspector@noblecrafts.com    / Password123!");
    console.log("3. Heritage Manager:  manager@heritagewood.com     / Password123!");
    console.log("4. Super Admin:       superadmin@platform.internal / SuperAdmin2026!");
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
    await adminPool.end();
  }
}

seed().catch(console.error);
