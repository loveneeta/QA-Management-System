/**
 * M16 Security Hardening Schema Migration (Additive & Idempotent)
 * - MFA pending secret & hashed single-use recovery codes
 * - Auditable QC inspection amendments (immutable once decided)
 * - Server-side evidence derivative / dimension / provenance columns
 * - Tenant isolation on live_messages
 * - Cleanup index on rate_limit_entries
 */
export const M16_SECURITY_DDL = `
-- 1. MFA pending enrollment column
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled_at timestamptz;

-- 2. Single-use hashed MFA recovery codes
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mfa_recovery_codes_user_idx ON mfa_recovery_codes(user_id) WHERE used_at IS NULL;

-- 3. Evidence provenance, dimension, derivative & duplicate columns
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS thumbnail_file_path text;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS derivative_file_path text;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS sha256_derivative text;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS image_width int;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS image_height int;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS watermark_source text DEFAULT 'server';
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS is_duplicate boolean DEFAULT false;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS duplicate_of_evidence_id uuid REFERENCES qc_evidence(id);
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS rework_order_id uuid;
CREATE INDEX IF NOT EXISTS qc_evidence_sha_tenant_idx ON qc_evidence(tenant_id, sha256_original);

-- 4. Inspection amendments workflow (append-only once decided)
CREATE TABLE IF NOT EXISTS qc_inspection_amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES companies(id),
  inspection_id uuid NOT NULL REFERENCES qc_inspections(id),
  version_number int NOT NULL,
  requested_by uuid NOT NULL REFERENCES users(id),
  reason text NOT NULL,
  original_snapshot jsonb NOT NULL,
  proposed_changes jsonb NOT NULL,
  impact_assessment jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  decision_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, inspection_id, version_number)
);
CREATE INDEX IF NOT EXISTS qc_insp_amendments_tenant_insp_idx ON qc_inspection_amendments(tenant_id, inspection_id, created_at DESC);

ALTER TABLE qc_inspection_amendments ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_inspection_amendments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qc_inspection_amendments_tenant_policy ON qc_inspection_amendments;
CREATE POLICY qc_inspection_amendments_tenant_policy ON qc_inspection_amendments
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION prevent_decided_amendment_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'qc_inspection_amendments records cannot be deleted (immutable audit history)';
  END IF;
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'Decided amendment record % cannot be modified (immutable audit history)', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_decided_amendment_mutation ON qc_inspection_amendments;
CREATE TRIGGER trg_prevent_decided_amendment_mutation
  BEFORE UPDATE OR DELETE ON qc_inspection_amendments
  FOR EACH ROW EXECUTE FUNCTION prevent_decided_amendment_mutation();

-- 5. Tenant scoping on realtime live_messages
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'live_messages') THEN
    ALTER TABLE live_messages ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES companies(id);
    ALTER TABLE live_messages ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id);
    ALTER TABLE live_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE live_messages FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS live_messages_tenant_policy ON live_messages;
    CREATE POLICY live_messages_tenant_policy ON live_messages
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;

-- 6. Index for expired rate-limit cleanup
CREATE INDEX IF NOT EXISTS rate_limit_entries_expires_idx ON rate_limit_entries(expires_at);

-- 7. Least-privilege grants for qa_app_user
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qa_app_user') THEN
    GRANT SELECT, INSERT, UPDATE ON qc_inspection_amendments TO qa_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_entries TO qa_app_user;
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'live_messages') THEN
      GRANT SELECT, INSERT ON live_messages TO qa_app_user;
    END IF;
  END IF;
END $$;
`;
