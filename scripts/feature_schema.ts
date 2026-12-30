/** Additive schema for the configurable QA workflows. No business limits are seeded. */
export const FEATURE_DDL = `
ALTER TABLE products ADD COLUMN IF NOT EXISTS weight_kg numeric(10,3) CHECK (weight_kg > 0);
ALTER TABLE products ALTER COLUMN tolerance_mm DROP DEFAULT;
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS defect_code text;
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'portal';
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS suspected_root_cause text;
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS confirmed_root_cause text;
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS photo_category text;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS quality_requirements jsonb;
ALTER TABLE qc_inspection_items ADD COLUMN IF NOT EXISTS verified_at timestamptz;
CREATE TABLE IF NOT EXISTS qc_checklist_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  category_id uuid NOT NULL REFERENCES product_categories(id), product_id uuid REFERENCES products(id),
  stage text NOT NULL, version integer NOT NULL, reference text NOT NULL, items jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS qc_checklist_version_scope_idx
  ON qc_checklist_versions(tenant_id,category_id,coalesce(product_id,'00000000-0000-0000-0000-000000000000'::uuid),stage,version);
CREATE TABLE IF NOT EXISTS quality_cost_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  inspection_id uuid NOT NULL REFERENCES qc_inspections(id), kind text NOT NULL CHECK(kind IN ('rework','scrap','other')),
  amount numeric(14,2) NOT NULL CHECK(amount > 0), currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  note text NOT NULL, recorded_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quality_cost_inspection_idx ON quality_cost_entries(tenant_id,inspection_id);
ALTER TABLE quality_cases DROP CONSTRAINT IF EXISTS quality_cases_status_check;
ALTER TABLE quality_cases ADD CONSTRAINT quality_cases_status_check CHECK (
  status IN ('open','new','under_review','verified','assigned','in_progress','awaiting_qc','resolved','closed','reopened')
);

CREATE TABLE IF NOT EXISTS quality_case_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  case_id uuid NOT NULL REFERENCES quality_cases(id), uploaded_by uuid NOT NULL REFERENCES users(id),
  original_file_path text NOT NULL, watermarked_file_path text NOT NULL, derivative_file_path text, file_name text NOT NULL,
  mime_type text NOT NULL, file_size_bytes integer NOT NULL,
  sha256_original text NOT NULL, sha256_watermarked text NOT NULL,
  sha256_derivative text,
  category text NOT NULL DEFAULT 'complaint', server_received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE quality_case_evidence ADD COLUMN IF NOT EXISTS sha256_derivative text;
ALTER TABLE quality_case_evidence ADD COLUMN IF NOT EXISTS derivative_file_path text;
ALTER TABLE quality_case_evidence ADD COLUMN IF NOT EXISTS file_name text;
ALTER TABLE quality_case_evidence ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'complaint';
CREATE INDEX IF NOT EXISTS quality_case_evidence_case_idx ON quality_case_evidence(tenant_id,case_id,server_received_at);

CREATE TABLE IF NOT EXISTS quality_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  user_id uuid NOT NULL REFERENCES users(id), case_id uuid REFERENCES quality_cases(id),
  kind text NOT NULL, message text NOT NULL, dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
  UNIQUE(tenant_id,user_id,dedupe_key)
);
CREATE INDEX IF NOT EXISTS quality_notifications_unread_idx ON quality_notifications(tenant_id,user_id,created_at DESC) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS qc_photo_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  category_id uuid NOT NULL REFERENCES product_categories(id), stage text NOT NULL,
  photo_code text NOT NULL, label text NOT NULL, guide_text text NOT NULL,
  aspect_width integer NOT NULL CHECK(aspect_width BETWEEN 1 AND 100),
  aspect_height integer NOT NULL CHECK(aspect_height BETWEEN 1 AND 100),
  required boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true,
  version integer NOT NULL CHECK(version > 0), created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,category_id,stage,photo_code,version)
);
CREATE INDEX IF NOT EXISTS qc_photo_templates_lookup_idx ON qc_photo_templates(tenant_id,category_id,stage,active,version DESC);

CREATE TABLE IF NOT EXISTS qc_test_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  category_id uuid NOT NULL REFERENCES product_categories(id), stage text NOT NULL,
  test_code text NOT NULL, title text NOT NULL, method text NOT NULL,
  equipment text, unit text, min_value numeric, max_value numeric,
  acceptance_criteria text NOT NULL, required boolean NOT NULL DEFAULT true,
  published boolean NOT NULL DEFAULT false, version integer NOT NULL CHECK(version > 0),
  created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,category_id,stage,test_code,version),
  CHECK(min_value IS NULL OR max_value IS NULL OR min_value <= max_value)
);
CREATE INDEX IF NOT EXISTS qc_test_templates_lookup_idx ON qc_test_templates(tenant_id,category_id,stage,published,version DESC);

CREATE TABLE IF NOT EXISTS qc_product_test_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  product_id uuid NOT NULL REFERENCES products(id), template_id uuid NOT NULL REFERENCES qc_test_templates(id),
  enabled boolean NOT NULL DEFAULT true, instructions text,
  approved_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,product_id,template_id)
);

CREATE TABLE IF NOT EXISTS qc_test_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  inspection_id uuid NOT NULL REFERENCES qc_inspections(id), template_id uuid NOT NULL REFERENCES qc_test_templates(id),
  result text NOT NULL CHECK(result IN ('pass','fail','na')),
  measured_value numeric, observation text, evidence_id uuid REFERENCES qc_evidence(id),
  tested_by uuid NOT NULL REFERENCES users(id), tested_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,inspection_id,template_id)
);

CREATE TABLE IF NOT EXISTS qc_defect_patterns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  product_id uuid REFERENCES products(id), defect_code text NOT NULL,
  floor_id uuid REFERENCES factory_floors(id), department_id uuid REFERENCES factory_departments(id),
  occurrence_count integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'candidate'
    CHECK(status IN ('candidate','confirmed','dismissed','merged')),
  merged_into uuid REFERENCES qc_defect_patterns(id), reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz, review_note text, last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qc_defect_patterns_review_idx ON qc_defect_patterns(tenant_id,status,last_seen_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  phone_number_id text NOT NULL UNIQUE, enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  provider_message_id text NOT NULL UNIQUE, phone_number_id text NOT NULL, sender text NOT NULL,
  message_type text NOT NULL, text_body text, media_id text,
  processing_status text NOT NULL DEFAULT 'received' CHECK(processing_status IN ('received','processed','failed')),
  case_id uuid REFERENCES quality_cases(id), error_text text,
  received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS whatsapp_messages_sender_idx ON whatsapp_messages(tenant_id,sender,received_at DESC);
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS reply_text text;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS reply_sent_at timestamptz;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE quality_cases ADD COLUMN IF NOT EXISTS whatsapp_message_id text;
CREATE UNIQUE INDEX IF NOT EXISTS quality_cases_whatsapp_id_idx ON quality_cases(tenant_id,whatsapp_message_id) WHERE whatsapp_message_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS whatsapp_intake_sessions (
  tenant_id uuid NOT NULL REFERENCES companies(id), sender text NOT NULL, phone_number_id text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id,sender,phone_number_id)
);
CREATE TABLE IF NOT EXISTS quality_report_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  requested_by uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'queued'
    CHECK(status IN ('queued','completed','failed')), csv_content text, error_text text,
  attempts integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS quality_report_jobs_tenant_idx ON quality_report_jobs(tenant_id,created_at DESC);
CREATE TABLE IF NOT EXISTS workspace_vitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  metric_name text NOT NULL, metric_value double precision NOT NULL, route text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workspace_vitals_tenant_idx ON workspace_vitals(tenant_id,created_at DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['quality_case_evidence','quality_notifications','qc_photo_templates',
    'qc_test_templates','qc_product_test_configs','qc_test_results','qc_defect_patterns',
    'whatsapp_channels','whatsapp_messages','whatsapp_intake_sessions','quality_report_jobs','workspace_vitals','qc_checklist_versions','quality_cost_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('DROP POLICY IF EXISTS feature_tenant ON %I',t);
    EXECUTE format('CREATE POLICY feature_tenant ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
    GRANT SELECT,INSERT,UPDATE ON quality_notifications,qc_product_test_configs,qc_test_results,qc_defect_patterns,whatsapp_messages TO qa_app_user;
    GRANT SELECT,INSERT,UPDATE,DELETE ON whatsapp_intake_sessions TO qa_app_user;
    GRANT SELECT,INSERT,UPDATE ON quality_report_jobs TO qa_app_user;
    GRANT SELECT,INSERT ON workspace_vitals TO qa_app_user;
    GRANT SELECT,INSERT ON qc_checklist_versions TO qa_app_user;
    REVOKE UPDATE,DELETE ON qc_checklist_versions FROM qa_app_user;
    GRANT SELECT,INSERT ON quality_cost_entries TO qa_app_user;
    REVOKE UPDATE,DELETE ON quality_cost_entries FROM qa_app_user;
    GRANT SELECT,INSERT,UPDATE ON whatsapp_channels TO qa_app_user;
    GRANT SELECT,INSERT ON quality_case_evidence,qc_photo_templates,qc_test_templates,whatsapp_channels TO qa_app_user;
    REVOKE UPDATE,DELETE ON quality_case_evidence,qc_photo_templates,qc_test_templates FROM qa_app_user;
    REVOKE DELETE ON whatsapp_channels FROM qa_app_user;
  END IF;
END $$;
`;
