import { adminPool } from "../src/db";
import crypto from "crypto";

async function runMilestone3Migration() {
  console.log("=== Starting Milestone 3 Database Migration & RLS Enforcement ===");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Create product_categories
    console.log("Creating table: product_categories...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS product_categories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(50) NOT NULL,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_product_categories_tenant_code UNIQUE (tenant_id, code)
      );
    `);

    // 2. Create products
    console.log("Creating table: products...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS products (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        category_id UUID REFERENCES product_categories(id) ON DELETE SET NULL,
        sku VARCHAR(100) NOT NULL,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        material VARCHAR(100),
        finish VARCHAR(100),
        length_mm INT,
        width_mm INT,
        height_mm INT,
        tolerance_mm NUMERIC(5, 2) DEFAULT 2.00,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_products_tenant_sku UNIQUE (tenant_id, sku)
      );
    `);

    // 3. Create product_drawings (CAD & Specs)
    console.log("Creating table: product_drawings...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS product_drawings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        drawing_number VARCHAR(100) NOT NULL,
        title VARCHAR(255) NOT NULL,
        version VARCHAR(20) NOT NULL DEFAULT 'v1.0',
        file_url TEXT NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size_bytes INT NOT NULL,
        mime_type VARCHAR(100) NOT NULL,
        sha256_checksum VARCHAR(64) NOT NULL,
        is_current BOOLEAN NOT NULL DEFAULT true,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_product_drawings_version UNIQUE (tenant_id, product_id, version)
      );
    `);

    // 4. Create customers
    console.log("Creating table: customers...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS customers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        code VARCHAR(50) NOT NULL,
        name VARCHAR(255) NOT NULL,
        contact_email VARCHAR(255),
        phone VARCHAR(50),
        address TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_customers_tenant_code UNIQUE (tenant_id, code)
      );
    `);

    // 5. Create production_orders
    console.log("Creating table: production_orders...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS production_orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
        order_number VARCHAR(100) NOT NULL,
        order_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        target_dispatch_date TIMESTAMPTZ NOT NULL,
        priority VARCHAR(20) NOT NULL DEFAULT 'standard',
        status VARCHAR(30) NOT NULL DEFAULT 'draft',
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_production_orders_tenant_number UNIQUE (tenant_id, order_number)
      );
    `);

    // 6. Create production_order_items
    console.log("Creating table: production_order_items...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS production_order_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        ordered_quantity INT NOT NULL CHECK (ordered_quantity > 0),
        batch_number VARCHAR(100),
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 7. Enable and Force Row-Level Security on all new tables
    console.log("Enabling and FORCING PostgreSQL RLS on all Milestone 3 tables...");
    const m3Tables = [
      "product_categories",
      "products",
      "product_drawings",
      "customers",
      "production_orders",
      "production_order_items",
    ];

    const superAdminCheck = `COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true`;

    for (const table of m3Tables) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);

      await client.query(`DROP POLICY IF EXISTS ${table}_tenant_isolation ON ${table};`);
      await client.query(`
        CREATE POLICY ${table}_tenant_isolation ON ${table}
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR ${superAdminCheck}
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR ${superAdminCheck}
        );
      `);

      await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${table} TO qa_app_user;`);
    }

    // 8. Create optimized performance indexes
    console.log("Creating composite indexes for tenant queries...");
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_products_tenant_category ON products(tenant_id, category_id);
      CREATE INDEX IF NOT EXISTS idx_products_tenant_sku ON products(tenant_id, sku);
      CREATE INDEX IF NOT EXISTS idx_drawings_tenant_product ON product_drawings(tenant_id, product_id);
      CREATE INDEX IF NOT EXISTS idx_orders_tenant_status ON production_orders(tenant_id, status);
      CREATE INDEX IF NOT EXISTS idx_orders_tenant_customer ON production_orders(tenant_id, customer_id);
      CREATE INDEX IF NOT EXISTS idx_order_items_tenant_order ON production_order_items(tenant_id, order_id);
    `);

    // 9. Seed Demo Data for Tenants (Noble Crafts and Heritage Woodworks)
    console.log("Seeding sample Master Data for active tenants...");
    const companiesRes = await client.query(`SELECT id, code, name FROM companies;`);

    for (const comp of companiesRes.rows) {
      // Create Category
      const catRes = await client.query(`
        INSERT INTO product_categories (tenant_id, name, code, description)
        VALUES ($1, 'Handcrafted Dining Suites', 'CAT-DIN', 'Solid wood dining tables, chairs, and benches')
        ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [comp.id]);
      const catId = catRes.rows[0].id;

      // Create Products
      const p1Res = await client.query(`
        INSERT INTO products (
          tenant_id, category_id, sku, name, description, material, finish,
          length_mm, width_mm, height_mm, tolerance_mm, status
        )
        VALUES (
          $1, $2, $3, $4,
          'Handmade solid wood 8-seater dining table with mortise and tenon joinery.',
          'Solid Teak & Brass Hardware', 'Natural Matte Polyurethane',
          2200, 1050, 760, 2.00, 'active'
        )
        ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [comp.id, catId, `${comp.code}-DT-01`, `${comp.name} Royal Teak Dining Table`]);
      const p1Id = p1Res.rows[0].id;

      const p2Res = await client.query(`
        INSERT INTO products (
          tenant_id, category_id, sku, name, description, material, finish,
          length_mm, width_mm, height_mm, tolerance_mm, status
        )
        VALUES (
          $1, $2, $3, $4,
          'Ergonomic handcrafted dining chair with woven cane backrest.',
          'Solid Teak Wood & Natural Rattan', 'Satin Walnut Lacquer',
          560, 520, 880, 1.50, 'active'
        )
        ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [comp.id, catId, `${comp.code}-DC-02`, `${comp.name} Artisan Cane Dining Chair`]);
      const p2Id = p2Res.rows[0].id;

      // Create CAD Drawing for Table
      const sampleDwgHash = crypto.createHash("sha256").update(`${comp.code}-DT-01-CAD-DATA`).digest("hex");
      await client.query(`
        INSERT INTO product_drawings (
          tenant_id, product_id, drawing_number, title, version,
          file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current, metadata
        )
        VALUES (
          $1, $2, $3, $4, 'v1.0',
          $5, $6, 2458120, 'application/pdf', $7, true,
          '{"approvedBy": "QA Engineering", "sheetCount": 3, "scale": "1:20"}'::jsonb
        )
        ON CONFLICT (tenant_id, product_id, version) DO NOTHING;
      `, [
        comp.id,
        p1Id,
        `DWG-${comp.code}-DT01`,
        `Technical Drawing & Assembly Blueprint - ${comp.name} Dining Table`,
        `/storage/drawings/${comp.id}/DWG-${comp.code}-DT01-v1.0.pdf`,
        `DWG-${comp.code}-DT01-v1.0.pdf`,
        sampleDwgHash,
      ]);

      // Create Customer
      const custRes = await client.query(`
        INSERT INTO customers (tenant_id, code, name, contact_email, phone, address)
        VALUES (
          $1, $2, $3,
          $4, '+1-800-555-0199',
          '800 Industrial Blvd, Stockholm, Sweden'
        )
        ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
        RETURNING id;
      `, [
        comp.id,
        `CUST-${comp.code}-01`,
        `Nordic Living Concepts Corp (${comp.code})`,
        `procurement@nordicliving.se`,
      ]);
      const custId = custRes.rows[0].id;

      // Create Production Order
      const targetDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days out
      const orderRes = await client.query(`
        INSERT INTO production_orders (
          tenant_id, customer_id, order_number, order_date, target_dispatch_date, priority, status, notes
        )
        VALUES (
          $1, $2, $3, NOW(), $4, 'rush', 'pending_inline_qc',
          'Export quality order for autumn retail launch. Mandatory First-5 Inline QC clearance required.'
        )
        ON CONFLICT (tenant_id, order_number) DO UPDATE SET notes = EXCLUDED.notes
        RETURNING id;
      `, [comp.id, custId, `PO-${comp.code}-2026-001`, targetDate]);
      const orderId = orderRes.rows[0].id;

      // Create Order Items
      await client.query(`
        INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
        VALUES
          ($1, $2, $3, 25, 'BATCH-2026-A1', 'pending_inline_qc'),
          ($1, $2, $4, 100, 'BATCH-2026-A2', 'pending_inline_qc')
        ON CONFLICT DO NOTHING;
      `, [comp.id, orderId, p1Id, p2Id]);
    }

    await client.query("COMMIT;");
    console.log("=== Milestone 3 Migration & Seeding Completed Successfully ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Milestone 3 Migration Failed:", err);
    throw err;
  } finally {
    client.release();
  }
}

runMilestone3Migration()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
