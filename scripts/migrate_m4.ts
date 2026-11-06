import { adminPool } from "../src/db";

async function runMilestone4Migration() {
  console.log("=== Starting Milestone 4 Database Migration & Inline QC Engine ===");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Create qc_checklists
    console.log("Creating table: qc_checklists...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_checklists (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        category_id UUID REFERENCES product_categories(id) ON DELETE CASCADE,
        product_id UUID REFERENCES products(id) ON DELETE CASCADE,
        stage VARCHAR(30) NOT NULL DEFAULT 'inline',
        title VARCHAR(255) NOT NULL,
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 2. Create qc_inspections
    console.log("Creating table: qc_inspections...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_inspections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        stage VARCHAR(30) NOT NULL DEFAULT 'inline',
        order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE RESTRICT,
        order_item_id UUID NOT NULL REFERENCES production_order_items(id) ON DELETE RESTRICT,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        drawing_id UUID REFERENCES product_drawings(id) ON DELETE SET NULL,
        inspector_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
        department_id UUID REFERENCES factory_departments(id) ON DELETE SET NULL,
        inspection_number VARCHAR(100) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'draft',
        inspected_quantity INT NOT NULL DEFAULT 5,
        accepted_quantity INT NOT NULL DEFAULT 0,
        rework_quantity INT NOT NULL DEFAULT 0,
        rejected_quantity INT NOT NULL DEFAULT 0,
        notes TEXT,
        submitted_at TIMESTAMPTZ,
        approved_at TIMESTAMPTZ,
        approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_inspections_tenant_number UNIQUE (tenant_id, inspection_number),
        CONSTRAINT chk_inspection_quantities CHECK (
          inspected_quantity >= 0 AND accepted_quantity >= 0 AND rework_quantity >= 0 AND rejected_quantity >= 0
        )
      );
    `);

    // 3. Create qc_inspection_items
    console.log("Creating table: qc_inspection_items...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_inspection_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
        piece_number INT NOT NULL DEFAULT 1 CHECK (piece_number >= 1 AND piece_number <= 5),
        item_name VARCHAR(255) NOT NULL,
        item_type VARCHAR(50) NOT NULL DEFAULT 'checklist',
        result VARCHAR(20) NOT NULL DEFAULT 'pass' CHECK (result IN ('pass', 'fail', 'na')),
        measured_value NUMERIC(8, 2),
        nominal_value NUMERIC(8, 2),
        tolerance_mm NUMERIC(5, 2),
        unit VARCHAR(20) DEFAULT 'mm',
        remarks TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 4. Create qc_defects
    console.log("Creating table: qc_defects...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_defects (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
        piece_number INT NOT NULL DEFAULT 1 CHECK (piece_number >= 1 AND piece_number <= 5),
        defect_code VARCHAR(50) NOT NULL,
        defect_category VARCHAR(100) NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'minor' CHECK (severity IN ('minor', 'major', 'critical')),
        description TEXT NOT NULL,
        action_recommended VARCHAR(30) NOT NULL DEFAULT 'rework' CHECK (action_recommended IN ('rework', 'scrap_reject', 'concession')),
        cad_x NUMERIC(6, 2),
        cad_y NUMERIC(6, 2),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 5. Quantity Invariant Validator Trigger Function
    console.log("Creating quantity invariant validator trigger...");
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_inspection_quantity_invariant()
      RETURNS TRIGGER AS $$
      BEGIN
        -- When inspection is submitted or completed, sum of dispositioned quantities must equal inspected quantity
        IF NEW.status IN ('submitted', 'under_review', 'approved', 'rework_required', 'rejected') THEN
          IF (NEW.accepted_quantity + NEW.rework_quantity + NEW.rejected_quantity) <> NEW.inspected_quantity THEN
            RAISE EXCEPTION 'Quantity Invariant Violation: accepted (%) + rework (%) + rejected (%) must equal inspected quantity (%)',
              NEW.accepted_quantity, NEW.rework_quantity, NEW.rejected_quantity, NEW.inspected_quantity;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_inspection_quantity_invariant ON qc_inspections;
      CREATE TRIGGER trg_validate_inspection_quantity_invariant
      BEFORE INSERT OR UPDATE ON qc_inspections
      FOR EACH ROW EXECUTE FUNCTION validate_inspection_quantity_invariant();
    `);

    // 6. Enable and Force Row-Level Security (RLS) on all M4 tables
    console.log("Enabling and FORCING PostgreSQL RLS on all Milestone 4 tables...");
    const m4Tables = [
      "qc_checklists",
      "qc_inspections",
      "qc_inspection_items",
      "qc_defects",
    ];

    const superAdminCheck = `COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true`;

    for (const table of m4Tables) {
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

    // 7. Create composite indexes
    console.log("Creating composite indexes for query performance...");
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_inspections_tenant_order ON qc_inspections(tenant_id, order_id);
      CREATE INDEX IF NOT EXISTS idx_inspections_tenant_product ON qc_inspections(tenant_id, product_id);
      CREATE INDEX IF NOT EXISTS idx_inspections_tenant_status ON qc_inspections(tenant_id, status);
      CREATE INDEX IF NOT EXISTS idx_inspection_items_tenant_insp ON qc_inspection_items(tenant_id, inspection_id);
      CREATE INDEX IF NOT EXISTS idx_defects_tenant_insp ON qc_defects(tenant_id, inspection_id);
    `);

    // 8. Seed Standard Inline QC Checklists for Active Tenants
    console.log("Seeding standard Inline QC checklists...");
    const companiesRes = await client.query(`SELECT id, code FROM companies;`);

    for (const comp of companiesRes.rows) {
      // Find category
      const catRes = await client.query(
        `SELECT id FROM product_categories WHERE tenant_id = $1 LIMIT 1;`,
        [comp.id]
      );
      const catId = catRes.rows[0]?.id || null;

      const checklistItems = [
        {
          id: "chk-dim-01",
          name: "Overall Length Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: 2200,
          toleranceMm: 2.0,
        },
        {
          id: "chk-dim-02",
          name: "Overall Width Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: 1050,
          toleranceMm: 2.0,
        },
        {
          id: "chk-dim-03",
          name: "Overall Height Dimension",
          type: "measurement",
          unit: "mm",
          nominalMm: 760,
          toleranceMm: 2.0,
        },
        {
          id: "chk-joint-01",
          name: "Mortise & Tenon Joint Fit & Flushness",
          type: "checklist",
          description: "No gaps greater than 0.2mm in primary load joints",
        },
        {
          id: "chk-surf-01",
          name: "Surface Roughness & Pre-Finish Sanding",
          type: "checklist",
          description: "Sanded to P240 grit minimum without cross-grain scratch marks",
        },
        {
          id: "chk-moist-01",
          name: "Timber Moisture Content (< 12%)",
          type: "measurement",
          unit: "%",
          nominalMm: 10.0,
          toleranceMm: 2.0,
        },
        {
          id: "chk-grain-01",
          name: "Wood Grain Pattern & Symmetrical Book-Matching",
          type: "checklist",
          description: "Tabletop planks harmonized for natural aesthetic",
        },
      ];

      await client.query(`
        INSERT INTO qc_checklists (tenant_id, category_id, stage, title, items)
        VALUES ($1, $2, 'inline', 'First-5 Inline QC Standard Inspection Protocol', $3)
        ON CONFLICT DO NOTHING;
      `, [comp.id, catId, JSON.stringify(checklistItems)]);
    }

    await client.query("COMMIT;");
    console.log("=== Milestone 4 Migration Completed Successfully ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Milestone 4 Migration Failed:", err);
    throw err;
  } finally {
    client.release();
  }
}

runMilestone4Migration()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
