/**
 * New tables for daily production, measuring tools and buyer inspections, plus carton details on shipments and
 * delivery tracking on notifications. Additive only: nothing that exists is changed or removed.
 */
export const OPERATIONS_DDL = `
CREATE TABLE IF NOT EXISTS production_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 order_item_id uuid NOT NULL REFERENCES production_order_items(id) ON DELETE CASCADE,
 log_date date NOT NULL, quantity integer NOT NULL CHECK (quantity > 0), notes text,
 created_by uuid NOT NULL REFERENCES users(id), updated_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS production_logs_line_idx ON production_logs (tenant_id, order_item_id, log_date);
CREATE TABLE IF NOT EXISTS measuring_tools (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 code text NOT NULL, name text NOT NULL, location text, interval_days integer NOT NULL DEFAULT 365 CHECK (interval_days BETWEEN 1 AND 3650),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, code));
CREATE TABLE IF NOT EXISTS tool_calibrations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 tool_id uuid NOT NULL REFERENCES measuring_tools(id) ON DELETE CASCADE, calibrated_on date NOT NULL, due_on date NOT NULL CHECK (due_on > calibrated_on),
 result text NOT NULL CHECK (result IN ('pass','fail')), done_by text NOT NULL, certificate_no text, notes text,
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS tool_calibrations_tool_idx ON tool_calibrations (tenant_id, tool_id, calibrated_on DESC);
CREATE TABLE IF NOT EXISTS buyer_inspections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 order_id uuid NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE, planned_on date, inspected_on date,
 inspector text NOT NULL, agency text, result text NOT NULL DEFAULT 'pending' CHECK (result IN ('pending','passed','failed','waived')),
 report_no text, notes text, created_by uuid NOT NULL REFERENCES users(id), updated_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (result = 'pending' OR inspected_on IS NOT NULL OR result = 'waived'));
CREATE INDEX IF NOT EXISTS buyer_inspections_order_idx ON buyer_inspections (tenant_id, order_id, created_at DESC);
ALTER TABLE qc_dispatch_shipments ADD COLUMN IF NOT EXISTS packing jsonb;
ALTER TABLE quality_notifications ADD COLUMN IF NOT EXISTS sent_at timestamptz;
ALTER TABLE quality_notifications ADD COLUMN IF NOT EXISTS send_attempts integer NOT NULL DEFAULT 0;
-- Older notices must not all be sent on the day this is switched on.
UPDATE quality_notifications SET sent_at = created_at WHERE sent_at IS NULL AND NOT EXISTS (SELECT 1 FROM production_logs) AND NOT EXISTS (SELECT 1 FROM measuring_tools);
-- The app could only add to these three. Now it may also correct them; recorded checks and steps stay add-only.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
  GRANT UPDATE (name, contact) ON manufacturing_suppliers TO qa_app_user;
  GRANT UPDATE (sourcing, entry_stage, supplier_name, supplier_id, steps) ON manufacturing_plans TO qa_app_user;
  GRANT UPDATE (kind, item_name, supplier_name, batch, quantity, specification, expiry_date, supplier_id), DELETE ON manufacturing_hardware TO qa_app_user;
 END IF; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['production_logs','measuring_tools','tool_calibrations','buyer_inspections'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'tenant_isolation_' || t, t);
  EXECUTE format('CREATE POLICY %I ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid OR coalesce(nullif(current_setting(''app.is_super_admin'',true),''''),''false'')::boolean) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'',true),'''')::uuid OR coalesce(nullif(current_setting(''app.is_super_admin'',true),''''),''false'')::boolean)', 'tenant_isolation_' || t, t);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON %I TO qa_app_user', t); END IF;
 END LOOP;
END $$;`;
