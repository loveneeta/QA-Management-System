import { adminPool } from "../src/db";

export async function runM7Migration() {
  console.log("Running Milestone 7 Migration: Midline QC & Configurable Sampling Rules...");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");

    // 1. Create qc_sampling_rules table
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_sampling_rules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        stage VARCHAR(30) NOT NULL DEFAULT 'midline' CHECK (stage IN ('midline', 'final')),
        name VARCHAR(100) NOT NULL,
        rule_type VARCHAR(30) NOT NULL CHECK (
          rule_type IN ('fixed_quantity', 'percentage', 'batch', 'milestone', 'manual')
        ),
        fixed_quantity INTEGER CHECK (fixed_quantity IS NULL OR fixed_quantity > 0),
        percentage NUMERIC(5, 2) CHECK (percentage IS NULL OR (percentage > 0 AND percentage <= 100)),
        batch_sample_size INTEGER CHECK (batch_sample_size IS NULL OR batch_sample_size > 0),
        milestone_percentage INTEGER CHECK (milestone_percentage IS NULL OR (milestone_percentage > 0 AND milestone_percentage <= 100)),
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 2. Create qc_polishing_sequences table
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_polishing_sequences (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        product_id UUID REFERENCES products(id) ON DELETE CASCADE,
        step_number INTEGER NOT NULL CHECK (step_number >= 1),
        step_name VARCHAR(100) NOT NULL,
        process_type VARCHAR(50) NOT NULL DEFAULT 'polishing' CHECK (
          process_type IN ('sanding', 'staining', 'sealing', 'coating', 'polishing', 'buffing')
        ),
        grit_or_material VARCHAR(100),
        cure_time_hours NUMERIC(4, 1) DEFAULT 0,
        inspection_criteria TEXT NOT NULL,
        is_mandatory BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_tenant_product_polishing_step'
        ) THEN
          ALTER TABLE qc_polishing_sequences 
          ADD CONSTRAINT uq_tenant_product_polishing_step 
          UNIQUE NULLS NOT DISTINCT (tenant_id, product_id, step_number);
        END IF;
      END $$;
    `);

    // 3. Alter qc_inspections table for midline sampling and polishing linkage
    await client.query(`
      ALTER TABLE qc_inspections 
      ADD COLUMN IF NOT EXISTS sampling_rule_type VARCHAR(30) CHECK (
        sampling_rule_type IS NULL OR 
        sampling_rule_type IN ('fixed_quantity', 'percentage', 'batch', 'milestone', 'manual')
      ),
      ADD COLUMN IF NOT EXISTS sampling_rule_id UUID REFERENCES qc_sampling_rules(id),
      ADD COLUMN IF NOT EXISTS sampling_reason TEXT,
      ADD COLUMN IF NOT EXISTS production_progress_pct INTEGER CHECK (
        production_progress_pct IS NULL OR 
        (production_progress_pct >= 0 AND production_progress_pct <= 100)
      ),
      ADD COLUMN IF NOT EXISTS polishing_sequence_id UUID REFERENCES qc_polishing_sequences(id);

      -- Relax Inline QC piece_number <= 5 constraint on qc_inspection_items and qc_defects
      -- to allow configurable sampling sizes in Midline QC (PRD 7.3)
      ALTER TABLE qc_inspection_items DROP CONSTRAINT IF EXISTS qc_inspection_items_piece_number_check;
      ALTER TABLE qc_inspection_items ADD CONSTRAINT qc_inspection_items_piece_number_check CHECK (piece_number >= 1);

      ALTER TABLE qc_defects DROP CONSTRAINT IF EXISTS qc_defects_piece_number_check;
      ALTER TABLE qc_defects ADD CONSTRAINT qc_defects_piece_number_check CHECK (piece_number >= 1);
    `);

    // 4. Enable and FORCE Row-Level Security (RLS)
    const tables = ["qc_sampling_rules", "qc_polishing_sequences"];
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

    // 5. Grant least-privilege permissions to qa_app_user
    await client.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON qc_sampling_rules TO qa_app_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON qc_polishing_sequences TO qa_app_user;
    `);

    // 6. Trigger: Validate that manual sampling quantity strictly requires recorded justification (PRD 7.3)
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_midline_manual_sampling_reason()
      RETURNS TRIGGER AS $$
      BEGIN
        IF NEW.stage = 'midline' AND NEW.sampling_rule_type = 'manual' THEN
          IF NEW.sampling_reason IS NULL OR TRIM(NEW.sampling_reason) = '' THEN
            RAISE EXCEPTION 'Mandatory requirement: Manual sampling quantity requires a recorded reason justification.';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_manual_sampling_reason ON qc_inspections;
      CREATE TRIGGER trg_validate_manual_sampling_reason
      BEFORE INSERT OR UPDATE ON qc_inspections
      FOR EACH ROW
      EXECUTE FUNCTION validate_midline_manual_sampling_reason();
    `);

    // 7. Trigger: Cross-tenant consistency trigger for sampling rules & polishing sequences
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_sampling_tenant_consistency()
      RETURNS TRIGGER AS $$
      DECLARE
        v_rule_tenant UUID;
        v_seq_tenant UUID;
      BEGIN
        IF NEW.sampling_rule_id IS NOT NULL THEN
          SELECT tenant_id INTO v_rule_tenant FROM qc_sampling_rules WHERE id = NEW.sampling_rule_id;
          IF v_rule_tenant IS NULL OR v_rule_tenant != NEW.tenant_id THEN
            RAISE EXCEPTION 'Cross-tenant violation: sampling rule % does not belong to tenant %',
              NEW.sampling_rule_id, NEW.tenant_id;
          END IF;
        END IF;

        IF NEW.polishing_sequence_id IS NOT NULL THEN
          SELECT tenant_id INTO v_seq_tenant FROM qc_polishing_sequences WHERE id = NEW.polishing_sequence_id;
          IF v_seq_tenant IS NULL OR v_seq_tenant != NEW.tenant_id THEN
            RAISE EXCEPTION 'Cross-tenant violation: polishing sequence % does not belong to tenant %',
              NEW.polishing_sequence_id, NEW.tenant_id;
          END IF;
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_sampling_tenant ON qc_inspections;
      CREATE TRIGGER trg_validate_sampling_tenant
      BEFORE INSERT OR UPDATE ON qc_inspections
      FOR EACH ROW
      EXECUTE FUNCTION validate_sampling_tenant_consistency();
    `);

    // 8. Performance Indexes
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_sampling_rules_tenant_stage ON qc_sampling_rules (tenant_id, stage);
      CREATE INDEX IF NOT EXISTS idx_polishing_sequences_tenant_product ON qc_polishing_sequences (tenant_id, product_id, step_number);
      CREATE INDEX IF NOT EXISTS idx_qc_inspections_stage_status ON qc_inspections (tenant_id, stage, status);
      CREATE INDEX IF NOT EXISTS idx_qc_inspections_sampling_rule ON qc_inspections (tenant_id, sampling_rule_id);
    `);

    await client.query("COMMIT;");
    console.log("Milestone 7 Migration successfully completed.");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Milestone 7 Migration failed:", err);
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1]?.includes("migrate_m7")) {
  runM7Migration()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}
