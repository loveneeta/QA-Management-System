import { adminPool } from "../src/db";

async function runMilestone5Migration() {
  console.log("=== Starting Milestone 5 Database Migration & Evidence Security Enforcement ===");
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // 1. Create qc_evidence
    console.log("Creating table: qc_evidence...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS qc_evidence (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
        order_id UUID REFERENCES production_orders(id) ON DELETE SET NULL,
        order_item_id UUID REFERENCES production_order_items(id) ON DELETE SET NULL,
        piece_number INT CHECK (piece_number BETWEEN 1 AND 5),
        defect_id UUID REFERENCES qc_defects(id) ON DELETE SET NULL,
        inspection_item_id UUID REFERENCES qc_inspection_items(id) ON DELETE SET NULL,
        evidence_type VARCHAR(50) NOT NULL DEFAULT 'inspection_photo',
        original_file_path TEXT NOT NULL,
        watermarked_file_path TEXT NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        file_size_bytes INT NOT NULL,
        mime_type VARCHAR(100) NOT NULL DEFAULT 'image/jpeg',
        sha256_original VARCHAR(64) NOT NULL,
        sha256_watermarked VARCHAR(64) NOT NULL,
        device_captured_at TIMESTAMPTZ NOT NULL,
        server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        watermark_text_burned TEXT NOT NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 2. Cross-Tenant Consistency Trigger: Verify inspection belongs to current tenant
    console.log("Creating cross-tenant consistency trigger...");
    await client.query(`
      CREATE OR REPLACE FUNCTION validate_evidence_tenant_consistency()
      RETURNS TRIGGER AS $$
      DECLARE
        v_insp_tenant UUID;
      BEGIN
        SELECT tenant_id INTO v_insp_tenant FROM qc_inspections WHERE id = NEW.inspection_id;
        IF v_insp_tenant IS NULL OR v_insp_tenant <> NEW.tenant_id THEN
          RAISE EXCEPTION 'Cross-tenant violation: inspection (%) does not belong to tenant (%)', NEW.inspection_id, NEW.tenant_id;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_validate_evidence_tenant_consistency ON qc_evidence;
      CREATE TRIGGER trg_validate_evidence_tenant_consistency
        BEFORE INSERT ON qc_evidence
        FOR EACH ROW
        EXECUTE FUNCTION validate_evidence_tenant_consistency();
    `);

    // 3. Immutability Trigger: Prevent modification or deletion of submitted evidence
    console.log("Creating evidence immutability trigger function...");
    await client.query(`
      CREATE OR REPLACE FUNCTION prevent_evidence_modification_or_deletion()
      RETURNS TRIGGER AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'Cryptographic evidence is append-only and immutable. UPDATE operations are strictly prohibited on qc_evidence (id: %)', OLD.id;
        ELSIF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Non-repudiation violation: Photographic evidence records cannot be deleted from qc_evidence (id: %)', OLD.id;
        END IF;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_prevent_evidence_tampering ON qc_evidence;
      CREATE TRIGGER trg_prevent_evidence_tampering
        BEFORE UPDATE OR DELETE ON qc_evidence
        FOR EACH ROW
        EXECUTE FUNCTION prevent_evidence_modification_or_deletion();
    `);

    // 4. Enable and FORCE Row-Level Security
    console.log("Enabling and FORCING PostgreSQL RLS on qc_evidence...");
    await client.query(`
      ALTER TABLE qc_evidence ENABLE ROW LEVEL SECURITY;
      ALTER TABLE qc_evidence FORCE ROW LEVEL SECURITY;
    `);

    const superAdminCheck = `COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true`;

    await client.query(`
      DROP POLICY IF EXISTS qc_evidence_tenant_policy ON qc_evidence;
      CREATE POLICY qc_evidence_tenant_policy ON qc_evidence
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

    // 5. Grant Least-Privilege Permissions to qa_app_user
    console.log("Granting least-privilege permissions to qa_app_user on qc_evidence...");
    await client.query(`
      GRANT SELECT, INSERT ON qc_evidence TO qa_app_user;
    `);

    // 6. Create Performance Indexes
    console.log("Creating composite performance indexes...");
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_evidence_tenant_insp ON qc_evidence(tenant_id, inspection_id);
      CREATE INDEX IF NOT EXISTS idx_evidence_tenant_defect ON qc_evidence(tenant_id, defect_id);
      CREATE INDEX IF NOT EXISTS idx_evidence_tenant_piece ON qc_evidence(tenant_id, inspection_id, piece_number);
      CREATE INDEX IF NOT EXISTS idx_evidence_tenant_sha256 ON qc_evidence(tenant_id, sha256_original);
    `);

    await client.query("COMMIT;");
    console.log("=== Milestone 5 Database Migration Completed Successfully ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Milestone 5 Migration Failed:", err);
    throw err;
  } finally {
    client.release();
  }
}

runMilestone5Migration()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
