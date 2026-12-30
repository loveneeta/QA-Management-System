/** Additive manufacturing routing and traceable hardware QC. */
export const MANUFACTURING_DDL = `
CREATE TABLE IF NOT EXISTS manufacturing_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  name text NOT NULL, contact text, created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,name)
);
CREATE TABLE IF NOT EXISTS manufacturing_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  order_item_id uuid NOT NULL REFERENCES production_order_items(id), product_id uuid NOT NULL REFERENCES products(id),
  sourcing text NOT NULL CHECK (sourcing IN ('in_house','outsource')),
  entry_stage text NOT NULL CHECK (entry_stage IN ('raw_material','component','assembly','supplier')),
  supplier_name text, supplier_id uuid REFERENCES manufacturing_suppliers(id), steps text[] NOT NULL,
  assigned_to uuid REFERENCES users(id), created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,order_item_id),
  CHECK (sourcing <> 'outsource' OR nullif(trim(supplier_name),'') IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS production_stage_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  order_item_id uuid NOT NULL REFERENCES production_order_items(id) ON DELETE CASCADE,
  stage text NOT NULL CHECK(stage IN ('assembly_fit','polishing','packing','dispatch')),
  planned_date date NOT NULL, assigned_to uuid REFERENCES users(id),
  delay_reason text, updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,order_item_id,stage)
);
CREATE INDEX IF NOT EXISTS production_stage_tasks_assignee_idx ON production_stage_tasks(tenant_id,assigned_to,planned_date);
ALTER TABLE manufacturing_plans ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES users(id);
ALTER TABLE manufacturing_plans ADD COLUMN IF NOT EXISTS supplier_id uuid REFERENCES manufacturing_suppliers(id);
CREATE TABLE IF NOT EXISTS manufacturing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  plan_id uuid NOT NULL REFERENCES manufacturing_plans(id), step_index integer NOT NULL CHECK(step_index >= 0),
  outcome text NOT NULL CHECK(outcome IN ('pass','fail','na')), notes text NOT NULL,
  root_cause text, correction text, verification text, inspection_id uuid REFERENCES qc_inspections(id),
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE manufacturing_events ADD COLUMN IF NOT EXISTS checklist jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE manufacturing_events ADD COLUMN IF NOT EXISTS nonconformance jsonb;
CREATE TABLE IF NOT EXISTS manufacturing_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  product_id uuid NOT NULL REFERENCES products(id), stage text NOT NULL, version integer NOT NULL,
  reference text NOT NULL, topics text[] NOT NULL CHECK(cardinality(topics)>0),
  created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id,product_id,stage,version)
);
CREATE INDEX IF NOT EXISTS manufacturing_events_plan_idx ON manufacturing_events(tenant_id,plan_id,recorded_at);
CREATE TABLE IF NOT EXISTS manufacturing_hardware (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  plan_id uuid NOT NULL REFERENCES manufacturing_plans(id), kind text NOT NULL
    CHECK(kind IN ('hinge','screw','adhesive','sealant','slide','handle','connector','other')),
  item_name text NOT NULL, supplier_name text NOT NULL, supplier_id uuid REFERENCES manufacturing_suppliers(id), batch text NOT NULL,
  quantity integer NOT NULL CHECK(quantity > 0), specification text NOT NULL,
  expiry_date date, created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE manufacturing_hardware ADD COLUMN IF NOT EXISTS supplier_id uuid REFERENCES manufacturing_suppliers(id);
CREATE TABLE IF NOT EXISTS manufacturing_hardware_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
  hardware_id uuid NOT NULL REFERENCES manufacturing_hardware(id),
  outcome text NOT NULL CHECK(outcome IN ('pass','fail')), checks jsonb NOT NULL, notes text NOT NULL,
  root_cause text, correction text, verification text,
  recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS manufacturing_hardware_plan_idx ON manufacturing_hardware(tenant_id,plan_id);
CREATE INDEX IF NOT EXISTS manufacturing_checks_item_idx ON manufacturing_hardware_checks(tenant_id,hardware_id,recorded_at);
ALTER TABLE manufacturing_hardware_checks ADD COLUMN IF NOT EXISTS nonconformance jsonb;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['manufacturing_suppliers','manufacturing_plans','manufacturing_events','manufacturing_hardware','manufacturing_hardware_checks','manufacturing_templates','production_stage_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('DROP POLICY IF EXISTS manufacturing_tenant ON %I',t);
    EXECUTE format('CREATE POLICY manufacturing_tenant ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
      EXECUTE format('GRANT SELECT, INSERT ON %I TO qa_app_user',t);
      EXECUTE format('REVOKE UPDATE, DELETE ON %I FROM qa_app_user',t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
    GRANT UPDATE (assigned_to) ON manufacturing_plans TO qa_app_user;
    GRANT UPDATE (planned_date,assigned_to,delay_reason,updated_by,updated_at) ON production_stage_tasks TO qa_app_user;
  END IF;
END $$;
`;
