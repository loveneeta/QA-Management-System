export const QUALITY_DDL = `
CREATE TABLE IF NOT EXISTS quality_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 kind text NOT NULL CHECK(kind IN ('complaint','capa')), title text NOT NULL, description text NOT NULL,
 product_id uuid REFERENCES products(id), order_id uuid REFERENCES production_orders(id), department_id uuid REFERENCES factory_departments(id),
 defect_id uuid REFERENCES qc_defects(id), parent_id uuid REFERENCES quality_cases(id),
 reporter_id uuid NOT NULL REFERENCES users(id), owner_id uuid REFERENCES users(id), due_date date,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','assigned','resolved','closed')),
 root_cause text, corrective_action text, preventive_action text, effectiveness text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS quality_case_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 case_id uuid NOT NULL REFERENCES quality_cases(id), actor_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS quality_recurrence_settings (
 tenant_id uuid PRIMARY KEY REFERENCES companies(id), threshold int NOT NULL CHECK(threshold BETWEEN 2 AND 1000)
);
CREATE TABLE IF NOT EXISTS quality_case_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 case_id uuid NOT NULL REFERENCES quality_cases(id), description text NOT NULL,
 owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 completed_at timestamptz, completion_note text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS quality_defect_taxonomy (
 tenant_id uuid NOT NULL REFERENCES companies(id), code text NOT NULL, label text NOT NULL,
 category text NOT NULL, active boolean NOT NULL DEFAULT true, PRIMARY KEY(tenant_id,code)
);
CREATE INDEX IF NOT EXISTS quality_actions_case_idx ON quality_case_actions(tenant_id,case_id);
CREATE INDEX IF NOT EXISTS quality_cases_owner_idx ON quality_cases(tenant_id,owner_id,status,due_date);
CREATE INDEX IF NOT EXISTS quality_cases_list_idx ON quality_cases(tenant_id,kind,created_at DESC,id);
CREATE INDEX IF NOT EXISTS quality_cases_reporter_idx ON quality_cases(tenant_id,reporter_id,created_at DESC);
CREATE INDEX IF NOT EXISTS quality_events_case_idx ON quality_case_events(tenant_id,case_id,created_at);
CREATE INDEX IF NOT EXISTS quality_defect_recurrence_idx ON qc_defects(tenant_id,created_at,inspection_id);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['quality_cases','quality_case_events','quality_recurrence_settings','quality_case_actions','quality_defect_taxonomy'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('DROP POLICY IF EXISTS quality_tenant ON %I',t);
 EXECUTE format('CREATE POLICY quality_tenant ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
 GRANT SELECT,INSERT,UPDATE ON quality_cases,quality_recurrence_settings,quality_case_actions,quality_defect_taxonomy TO qa_app_user;
 GRANT SELECT,INSERT ON quality_case_events TO qa_app_user;
 END IF;
END $$;
`;
