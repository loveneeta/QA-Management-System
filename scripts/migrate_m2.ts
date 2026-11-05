import { adminPool } from "../src/db";

async function migrateM2() {
  console.log("=== Running Milestone 2 Schema Migration ===");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Add columns to companies
    await client.query(`
      ALTER TABLE companies 
      ADD COLUMN IF NOT EXISTS logo_url VARCHAR(255),
      ADD COLUMN IF NOT EXISTS watermark_text VARCHAR(100),
      ADD COLUMN IF NOT EXISTS address TEXT,
      ADD COLUMN IF NOT EXISTS phone VARCHAR(50),
      ADD COLUMN IF NOT EXISTS email VARCHAR(255),
      ADD COLUMN IF NOT EXISTS storage_allocation_mb INTEGER NOT NULL DEFAULT 5120;
    `);

    // 2. Add columns to factory_departments
    await client.query(`
      ALTER TABLE factory_departments
      ADD COLUMN IF NOT EXISTS description TEXT,
      ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';
    `);

    // 3. Enable & FORCE RLS on companies table
    await client.query(`
      ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
      ALTER TABLE companies FORCE ROW LEVEL SECURITY;
    `);

    const superAdminCheck = `COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true`;

    await client.query(`
      DROP POLICY IF EXISTS companies_select_policy ON companies;
      CREATE POLICY companies_select_policy ON companies
        FOR SELECT
        USING (
          id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR ${superAdminCheck}
        );

      DROP POLICY IF EXISTS companies_update_policy ON companies;
      CREATE POLICY companies_update_policy ON companies
        FOR UPDATE
        USING (
          id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR ${superAdminCheck}
        )
        WITH CHECK (
          id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR ${superAdminCheck}
        );

      DROP POLICY IF EXISTS companies_insert_policy ON companies;
      CREATE POLICY companies_insert_policy ON companies
        FOR INSERT
        WITH CHECK (${superAdminCheck});
    `);

    // 4. Update demo tenants with watermark & company profile information
    await client.query(`
      UPDATE companies 
      SET 
        watermark_text = 'NOBLE ART & CRAFT - QC VERIFIED',
        address = 'Plot 42, Handicraft Export Zone, Jodhpur, Rajasthan 342001',
        phone = '+91 291 2548900',
        email = 'quality@noblecrafts.com'
      WHERE code = 'NOBLE_CRAFTS';

      UPDATE companies 
      SET 
        watermark_text = 'HERITAGE WOODWORKS - QC INSPECTION',
        address = 'Sector 18, Industrial Area, Jaipur, Rajasthan 302013',
        phone = '+91 141 4987100',
        email = 'qa@heritagewood.com'
      WHERE code = 'HERITAGE_WOOD';
    `);

    // 5. Seed sample departments for Noble Crafts
    const nobleRes = await client.query("SELECT id FROM companies WHERE code = 'NOBLE_CRAFTS'");
    if (nobleRes.rows.length > 0) {
      const nobleId = nobleRes.rows[0].id;
      const floorRes = await client.query("SELECT id FROM factory_floors WHERE tenant_id = $1 LIMIT 1", [nobleId]);
      if (floorRes.rows.length > 0) {
        const floorId = floorRes.rows[0].id;
        await client.query(`
          INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
          VALUES 
            ($1, $2, 'Sanding & Pre-Polish Dept', 'DEP-SAN', 'Surface prep before primer and sealer coats'),
            ($1, $2, 'PU Spray Booth 1', 'DEP-PU1', 'Polyurethane top coat application')
          ON CONFLICT (tenant_id, code) DO NOTHING;
        `, [nobleId, floorId]);
      }
    }

    // 6. Seed sample departments for Heritage Woodworks
    const heritageRes = await client.query("SELECT id FROM companies WHERE code = 'HERITAGE_WOOD'");
    if (heritageRes.rows.length > 0) {
      const heritageId = heritageRes.rows[0].id;
      const hFloorRes = await client.query("SELECT id FROM factory_floors WHERE tenant_id = $1 LIMIT 1", [heritageId]);
      if (hFloorRes.rows.length > 0) {
        const hFloorId = hFloorRes.rows[0].id;
        await client.query(`
          INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
          VALUES 
            ($1, $2, 'Veneer Matching Section', 'DEP-VEN', 'Bookmatching and marquetry pressing'),
            ($1, $2, 'CNC Carving Line', 'DEP-CNC', '5-axis relief carving and detailing')
          ON CONFLICT (tenant_id, code) DO NOTHING;
        `, [heritageId, hFloorId]);
      }
    }

    // 7. Seed sample floor assignment for Noble Inspector
    const inspectorRes = await client.query("SELECT id FROM users WHERE email = 'inspector@noblecrafts.com'");
    if (inspectorRes.rows.length > 0 && nobleRes.rows.length > 0) {
      const inspectorId = inspectorRes.rows[0].id;
      const nobleId = nobleRes.rows[0].id;
      const floorRes = await client.query("SELECT id FROM factory_floors WHERE tenant_id = $1 LIMIT 1", [nobleId]);
      if (floorRes.rows.length > 0) {
        await client.query(`
          INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id)
          VALUES ($1, $2, $3)
          ON CONFLICT (tenant_id, user_id, floor_id) DO NOTHING;
        `, [nobleId, inspectorId, floorRes.rows[0].id]);
      }
    }

    await client.query("COMMIT;");
    console.log("=== Milestone 2 Migration Succeeded ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
    await adminPool.end();
  }
}

migrateM2().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
