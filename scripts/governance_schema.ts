/** Additive furniture and handicraft quality-governance records. */
export const GOVERNANCE_DDL = `
CREATE TABLE IF NOT EXISTS product_reference_photos (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 product_id uuid NOT NULL REFERENCES products(id), kind text NOT NULL CHECK(kind IN ('golden','acceptable','defect')),
 label text NOT NULL, notes text NOT NULL DEFAULT '', file_name text NOT NULL, file_path text NOT NULL,
 mime_type text NOT NULL, sha256 text NOT NULL, uploaded_by uuid NOT NULL REFERENCES users(id),
 approved_by uuid REFERENCES users(id), approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_reference_lookup ON product_reference_photos(tenant_id,product_id,kind,created_at DESC);

CREATE TABLE IF NOT EXISTS controlled_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 code text NOT NULL, title text NOT NULL, kind text NOT NULL CHECK(kind IN ('policy','procedure','specification','manual')),
 version integer NOT NULL CHECK(version>0), body text NOT NULL,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','superseded')),
 created_by uuid NOT NULL REFERENCES users(id), approved_by uuid REFERENCES users(id),
 approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,code,version)
);
CREATE TABLE IF NOT EXISTS training_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 document_id uuid NOT NULL REFERENCES controlled_documents(id), user_id uuid NOT NULL REFERENCES users(id),
 due_date date NOT NULL, completed_at timestamptz, completion_note text,
 assigned_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,document_id,user_id)
);
CREATE TABLE IF NOT EXISTS quality_objectives (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 title text NOT NULL, measure text NOT NULL, target text NOT NULL, current_value text,
 owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','achieved','retired')),
 created_by uuid NOT NULL REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS supplier_qualifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 supplier_id uuid NOT NULL REFERENCES manufacturing_suppliers(id),
 status text NOT NULL CHECK(status IN ('pending','approved','blocked')),
 material_scope text NOT NULL, documentation text NOT NULL DEFAULT '', sample_review text NOT NULL DEFAULT '',
 decision_note text NOT NULL, reviewed_by uuid NOT NULL REFERENCES users(id),
 reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplier_qualifications_lookup ON supplier_qualifications(tenant_id,supplier_id,reviewed_at DESC);
CREATE TABLE IF NOT EXISTS supplier_scars (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 supplier_id uuid NOT NULL REFERENCES manufacturing_suppliers(id), order_item_id uuid REFERENCES production_order_items(id),
 issue text NOT NULL, containment text, root_cause text, corrective_action text, preventive_action text,
 verification text, owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','action_submitted','verified','closed')),
 created_by uuid NOT NULL REFERENCES users(id), verified_by uuid REFERENCES users(id),
 verified_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quality_risks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 title text NOT NULL, category text NOT NULL, likelihood integer NOT NULL CHECK(likelihood BETWEEN 1 AND 5),
 severity integer NOT NULL CHECK(severity BETWEEN 1 AND 5), mitigation text NOT NULL,
 owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','mitigating','verified','closed')),
 linked_case_id uuid REFERENCES quality_cases(id), created_by uuid NOT NULL REFERENCES users(id),
 verified_by uuid REFERENCES users(id), verification text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS internal_audits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 title text NOT NULL, scope text NOT NULL, planned_date date NOT NULL,
 auditor_id uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'scheduled'
   CHECK(status IN ('scheduled','in_progress','closed')),
 conclusion text, closed_at timestamptz, created_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_findings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 audit_id uuid NOT NULL REFERENCES internal_audits(id), description text NOT NULL,
 severity text NOT NULL CHECK(severity IN ('minor','major','critical')),
 action_owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 action_note text, closed_at timestamptz, recorded_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS complaint_communications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 case_id uuid NOT NULL REFERENCES quality_cases(id), kind text NOT NULL
   CHECK(kind IN ('acknowledgment','update','resolution','follow_up')),
 channel text NOT NULL CHECK(channel IN ('email','phone','whatsapp','in_person','other')),
 summary text NOT NULL, communicated_at timestamptz NOT NULL,
 recorded_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS capa_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 case_id uuid NOT NULL REFERENCES quality_cases(id), review_type text NOT NULL
   CHECK(review_type IN ('manager_recommendation','admin_approval')),
 decision text NOT NULL CHECK(decision IN ('approved','rejected')),
 note text NOT NULL, reviewed_by uuid NOT NULL REFERENCES users(id), reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS capa_reviews_case ON capa_reviews(tenant_id,case_id,reviewed_at DESC);

CREATE TABLE IF NOT EXISTS management_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 period_start date NOT NULL, period_end date NOT NULL CHECK(period_end>=period_start),
 summary text NOT NULL, snapshot jsonb NOT NULL, status text NOT NULL DEFAULT 'draft'
   CHECK(status IN ('draft','closed')),
 created_by uuid NOT NULL REFERENCES users(id), closed_by uuid REFERENCES users(id),
 closed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS management_review_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 review_id uuid NOT NULL REFERENCES management_reviews(id), description text NOT NULL,
 owner_id uuid NOT NULL REFERENCES users(id), due_date date NOT NULL,
 completed_at timestamptz, completion_note text,
 created_at timestamptz NOT NULL DEFAULT now()
);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['product_reference_photos','controlled_documents','training_assignments',
  'quality_objectives','supplier_qualifications','supplier_scars','quality_risks','internal_audits',
  'audit_findings','complaint_communications','capa_reviews','management_reviews','management_review_actions'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('DROP POLICY IF EXISTS governance_tenant ON %I',t);
  EXECUTE format('CREATE POLICY governance_tenant ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
   EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO qa_app_user',t);
   EXECUTE format('REVOKE DELETE ON %I FROM qa_app_user',t);
  END IF;
 END LOOP;
END $$;
`;
