import { adminPool } from "../src/db";

export async function runM6Migration() {
  console.log("Running Milestone 6 Migration: Rework & Rejection Management...");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");

    // 1. Alter qc_inspections to support linked reinspections
    await client.query(`
      ALTER TABLE qc_inspections 
      ADD COLUMN IF NOT EXISTS parent_inspection_id UUID REFERENCES qc_inspections(id),
      ADD COLUMN IF NOT EXISTS rework_order_id UUID,
      ADD COLUMN IF NOT EXISTS is_reinspection BOOLEAN NOT NULL DEFAULT FALSE;
    `);

    // 2. Alter qc_evidence to support direct rework linkage
    await client.query(`
      ALTER TABLE qc_evidence
      ADD COLUMN IF NOT EXISTS rework_order_id UUID;
    `);

    // 3. Create rework_orders table
    await client.query(`
      CREATE TABLE IF NOT EXISTS rework_orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        rework_number VARCHAR(50) NOT NULL,
        original_inspection_id UUID NOT NULL REFERENCES qc_inspections(id),
        defect_id UUID REFERENCES qc_defects(id),
        order_id UUID NOT NULL REFERENCES production_orders(id),
        order_item_id UUID NOT NULL REFERENCES production_order_items(id),
        product_id UUID NOT NULL REFERENCES products(id),
        piece_number INTEGER,
        defect_category VARCHAR(100) NOT NULL,
        defect_description TEXT NOT NULL,
        defect_location VARCHAR(255),
        affected_quantity INTEGER NOT NULL DEFAULT 1 CHECK (affected_quantity >= 1),
        severity VARCHAR(20) NOT NULL DEFAULT 'major',
        department_id UUID REFERENCES factory_departments(id),
        assigned_to_user_id UUID REFERENCES users(id),
        assigned_date TIMESTAMPTZ,
        target_completion_date TIMESTAMPTZ,
        rework_status VARCHAR(50) NOT NULL DEFAULT 'open' CHECK (
          rework_status IN (
            'open', 'assigned', 'in_progress', 'completed', 
            'awaiting_reinspection', 'reinspection_passed', 'reinspection_failed', 
            'rejected', 'closed'
          )
        ),
        rework_notes TEXT,
        reinspection_id UUID REFERENCES qc_inspections(id),
        completed_at TIMESTAMPTZ,
        completed_by UUID REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_rework_number UNIQUE (tenant_id, rework_number)
      );
    `);

    // Link foreign keys now that rework_orders exists
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'fk_qc_inspections_rework_order'
        ) THEN
          ALTER TABLE qc_inspections 
          ADD CONSTRAINT fk_qc_inspections_rework_order 
          FOREIGN KEY (rework_order_id) REFERENCES rework_orders(id);
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'fk_qc_evidence_rework_order'
        ) THEN
          ALTER TABLE qc_evidence 
          ADD CONSTRAINT fk_qc_evidence_rework_order 
          FOREIGN KEY (rework_order_id) REFERENCES rework_orders(id);
        END IF;
      END $$;
    `);

    // 4. Create rework_events table (Append-only event log)
    await client.query(`
      CREATE TABLE IF NOT EXISTS rework_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        rework_order_id UUID NOT NULL REFERENCES rework_orders(id) ON DELETE CASCADE,
        from_status VARCHAR(50),
        to_status VARCHAR(50) NOT NULL,
        actor_id UUID NOT NULL REFERENCES users(id),
        action VARCHAR(50) NOT NULL,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 5. Create qc_rejections table (Rejection & Disposition Master)
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_rejections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        rejection_number VARCHAR(50) NOT NULL,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id),
        defect_id UUID REFERENCES qc_defects(id),
        order_id UUID NOT NULL REFERENCES production_orders(id),
        order_item_id UUID NOT NULL REFERENCES production_order_items(id),
        product_id UUID NOT NULL REFERENCES products(id),
        quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
        reason TEXT NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'critical',
        disposition_status VARCHAR(50) NOT NULL DEFAULT 'pending_disposition' CHECK (
          disposition_status IN (
            'pending_disposition', 'scrap', 'return_to_vendor', 'downgrade', 'authorized_disposition'
          )
        ),
        disposition_notes TEXT,
        dispositioned_by UUID REFERENCES users(id),
        dispositioned_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_rejection_number UNIQUE (tenant_id, rejection_number)
      );
    `);

    // 6. Enable and FORCE Row-Level Security (RLS) on all M6 tables
    const tables = ["rework_orders", "rework_events", "qc_rejections"];
    for (const table of tables) {
      await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
      await client.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`);

      await client.query(`
        DROP POLICY IF EXISTS tenant_isolation_${table} ON ${table};
        CREATE POLICY tenant_isolation_${table} ON ${table}
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR current_setting('app.is_super_admin', true) = 'true'
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
          OR current_setting('app.is_super_admin', true) = 'true'
        );
      `);
    }

    // 7. Grant least-privilege permissions to qa_app_user
    await client.query(`
      GRANT SELECT, INSERT, UPDATE ON rework_orders TO qa_app_user;
      GRANT SELECT, INSERT ON rework_events TO qa_app_user;
      GRANT SELECT, INSERT, UPDATE ON qc_rejections TO qa_app_user;
    `);

    // 8. Cross-tenant FK Consistency Validation Trigger for rework_orders
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_rework_tenant_consistency()
      RETURNS TRIGGER AS $$
      DECLARE
        v_inspection_tenant UUID;
      BEGIN
        SELECT tenant_id INTO v_inspection_tenant
        FROM qc_inspections
        WHERE id = NEW.original_inspection_id;

        IF v_inspection_tenant IS NULL OR v_inspection_tenant != NEW.tenant_id THEN
          RAISE EXCEPTION 'Cross-tenant violation: original inspection % does not belong to tenant %',
            NEW.original_inspection_id, NEW.tenant_id;
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_rework_tenant ON rework_orders;
      CREATE TRIGGER trg_validate_rework_tenant
      BEFORE INSERT OR UPDATE ON rework_orders
      FOR EACH ROW
      EXECUTE FUNCTION validate_rework_tenant_consistency();
    `);

    // 9. Cross-tenant FK Consistency Validation Trigger for qc_rejections
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_rejection_tenant_consistency()
      RETURNS TRIGGER AS $$
      DECLARE
        v_inspection_tenant UUID;
      BEGIN
        SELECT tenant_id INTO v_inspection_tenant
        FROM qc_inspections
        WHERE id = NEW.inspection_id;

        IF v_inspection_tenant IS NULL OR v_inspection_tenant != NEW.tenant_id THEN
          RAISE EXCEPTION 'Cross-tenant violation: inspection % does not belong to tenant %',
            NEW.inspection_id, NEW.tenant_id;
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_rejection_tenant ON qc_rejections;
      CREATE TRIGGER trg_validate_rejection_tenant
      BEFORE INSERT OR UPDATE ON qc_rejections
      FOR EACH ROW
      EXECUTE FUNCTION validate_rejection_tenant_consistency();
    `);

    // 10. Immutability Trigger for rework_events (Append-only non-repudiation)
    await client.query(`
      CREATE OR REPLACE FUNCTION prevent_rework_event_modification()
      RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION 'Rework event records are immutable and cannot be updated or deleted.';
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_prevent_rework_event_modification ON rework_events;
      CREATE TRIGGER trg_prevent_rework_event_modification
      BEFORE UPDATE OR DELETE ON rework_events
      FOR EACH ROW
      EXECUTE FUNCTION prevent_rework_event_modification();
    `);

    // 11. Indexes for high performance tenant filtering
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_rework_orders_tenant_status ON rework_orders (tenant_id, rework_status);
      CREATE INDEX IF NOT EXISTS idx_rework_orders_tenant_order ON rework_orders (tenant_id, order_id);
      CREATE INDEX IF NOT EXISTS idx_rework_orders_tenant_product ON rework_orders (tenant_id, product_id);
      CREATE INDEX IF NOT EXISTS idx_rework_orders_tenant_dept ON rework_orders (tenant_id, department_id);
      CREATE INDEX IF NOT EXISTS idx_rework_events_tenant_order ON rework_events (tenant_id, rework_order_id);
      CREATE INDEX IF NOT EXISTS idx_qc_rejections_tenant_status ON qc_rejections (tenant_id, disposition_status);
      CREATE INDEX IF NOT EXISTS idx_qc_inspections_parent ON qc_inspections (tenant_id, parent_inspection_id);
      CREATE INDEX IF NOT EXISTS idx_qc_inspections_rework_order ON qc_inspections (tenant_id, rework_order_id);
    `);

    await client.query("COMMIT;");
    console.log("Milestone 6 Migration successfully completed.");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Milestone 6 Migration failed:", err);
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1]?.includes("migrate_m6")) {
  runM6Migration()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
