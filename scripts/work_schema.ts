/** Types of work, the steps of each product, and where the pieces of an order are. Only adds four tables; nothing that exists is changed. */
const tables = ["work_types", "product_parts", "order_parts", "work_outside", "work_moves"];
const mine = "tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid OR coalesce(nullif(current_setting('app.is_super_admin',true),''),'false')::boolean";
export const WORK_DDL = `
CREATE TABLE IF NOT EXISTS work_types (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 grp varchar(60) NOT NULL, name varchar(100) NOT NULL, position integer NOT NULL DEFAULT 0, checks text[] NOT NULL DEFAULT '{}', outside boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, grp, name));
CREATE TABLE IF NOT EXISTS product_parts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE, name varchar(100) NOT NULL, whole boolean NOT NULL DEFAULT false, position integer NOT NULL DEFAULT 0,
 steps uuid[] NOT NULL CHECK (cardinality(steps) > 0), start_step integer NOT NULL DEFAULT 0 CHECK (start_step >= 0), updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, product_id, name));
CREATE UNIQUE INDEX IF NOT EXISTS product_parts_one_whole ON product_parts (tenant_id, product_id) WHERE whole;
CREATE TABLE IF NOT EXISTS order_parts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 order_item_id uuid NOT NULL REFERENCES production_order_items(id) ON DELETE CASCADE, name varchar(100) NOT NULL, whole boolean NOT NULL DEFAULT false, position integer NOT NULL DEFAULT 0,
 steps jsonb NOT NULL, start_step integer NOT NULL DEFAULT 0 CHECK (start_step >= 0), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, order_item_id, name));
CREATE UNIQUE INDEX IF NOT EXISTS order_parts_one_whole ON order_parts (tenant_id, order_item_id) WHERE whole;
CREATE TABLE IF NOT EXISTS work_outside (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, order_part_id uuid NOT NULL REFERENCES order_parts(id) ON DELETE CASCADE,
 step_index integer NOT NULL CHECK (step_index >= 0), supplier_id uuid NOT NULL REFERENCES manufacturing_suppliers(id), quantity integer NOT NULL CHECK (quantity > 0), due_on date, notes text,
 cancelled_at timestamptz, created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS work_outside_part_idx ON work_outside (tenant_id, order_part_id);
CREATE TABLE IF NOT EXISTS work_moves (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE, order_part_id uuid NOT NULL REFERENCES order_parts(id) ON DELETE CASCADE,
 step_index integer NOT NULL CHECK (step_index >= 0), quantity integer NOT NULL CHECK (quantity <> 0), outside_id uuid REFERENCES work_outside(id), notes text,
 recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS work_moves_part_idx ON work_moves (tenant_id, order_part_id, step_index);
${tables.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${t} FORCE ROW LEVEL SECURITY; DROP POLICY IF EXISTS tenant_isolation_${t} ON ${t};
CREATE POLICY tenant_isolation_${t} ON ${t} USING (${mine}) WITH CHECK (${mine});`).join("\n")}
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN
 GRANT SELECT,INSERT,UPDATE ON work_types,work_outside TO qa_app_user; GRANT SELECT,INSERT,UPDATE,DELETE ON product_parts,order_parts TO qa_app_user; GRANT SELECT,INSERT ON work_moves TO qa_app_user; REVOKE UPDATE,DELETE ON work_moves FROM qa_app_user; END IF; END $$;`;
