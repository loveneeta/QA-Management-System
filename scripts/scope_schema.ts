/** The last details asked for in the requirements documents. Only adds: new columns are empty, one new role, one new table. */
export const SCOPE_DDL = `
ALTER TABLE production_orders ADD COLUMN IF NOT EXISTS sales_order_number varchar(100);
ALTER TABLE production_orders ADD COLUMN IF NOT EXISTS production_start_date date;
ALTER TABLE products ADD COLUMN IF NOT EXISTS construction_specs text;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS started_at timestamptz;
CREATE INDEX IF NOT EXISTS ix_production_orders_sales_order ON production_orders (tenant_id, sales_order_number) WHERE sales_order_number IS NOT NULL;
INSERT INTO roles (id, name, description, permissions) VALUES ('PRODUCTION_STAFF', 'Production Staff', 'Does the repairs assigned to them, photographs the finished work, and reports problems.', '["rework:update_assigned","complaint:create","complaint:read_own","training:read_own"]'::jsonb) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS qc_drawing_marks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 inspection_id uuid NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE, drawing_id uuid NOT NULL REFERENCES product_drawings(id),
 piece_number integer NOT NULL CHECK (piece_number > 0), area text NOT NULL CHECK (area IN ('panel','component','edge','joint','surface','hardware')),
 cad_x numeric(6,2) NOT NULL CHECK (cad_x BETWEEN 0 AND 100), cad_y numeric(6,2) NOT NULL CHECK (cad_y BETWEEN 0 AND 100), note text,
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS qc_drawing_marks_idx ON qc_drawing_marks (tenant_id, inspection_id, piece_number);
ALTER TABLE qc_drawing_marks ENABLE ROW LEVEL SECURITY; ALTER TABLE qc_drawing_marks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_drawing_marks ON qc_drawing_marks;
CREATE POLICY tenant_isolation_qc_drawing_marks ON qc_drawing_marks USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid OR coalesce(nullif(current_setting('app.is_super_admin',true),''),'false')::boolean) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid OR coalesce(nullif(current_setting('app.is_super_admin',true),''),'false')::boolean);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN GRANT SELECT,INSERT,DELETE ON qc_drawing_marks TO qa_app_user; REVOKE UPDATE ON qc_drawing_marks FROM qa_app_user; END IF; END $$;`;
