import { GOVERNANCE_DDL } from "./governance_schema";

/** ISO 9001 records (the governance tables plus customer feedback). Only adds; nothing existing is changed. */
export const QUALITY_SYSTEM_DDL = `${GOVERNANCE_DDL}
CREATE TABLE IF NOT EXISTS customer_feedback (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES companies(id),
 customer_id uuid NOT NULL REFERENCES customers(id), received_on date NOT NULL, score integer NOT NULL CHECK (score BETWEEN 1 AND 5),
 channel text NOT NULL CHECK (channel IN ('email','phone','whatsapp','visit','survey','other')), comment text NOT NULL DEFAULT '',
 recorded_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS customer_feedback_idx ON customer_feedback (tenant_id, received_on DESC);
CREATE INDEX IF NOT EXISTS training_assignments_user_idx ON training_assignments (tenant_id, user_id, completed_at);
CREATE INDEX IF NOT EXISTS audit_findings_audit_idx ON audit_findings (tenant_id, audit_id);
CREATE INDEX IF NOT EXISTS management_review_actions_idx ON management_review_actions (tenant_id, review_id);
CREATE INDEX IF NOT EXISTS supplier_scars_idx ON supplier_scars (tenant_id, supplier_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quality_risks_idx ON quality_risks (tenant_id, status);
CREATE INDEX IF NOT EXISTS quality_objectives_idx ON quality_objectives (tenant_id, status);
CREATE INDEX IF NOT EXISTS internal_audits_idx ON internal_audits (tenant_id, planned_date DESC);
CREATE INDEX IF NOT EXISTS management_reviews_idx ON management_reviews (tenant_id, period_end DESC);
CREATE OR REPLACE FUNCTION keep_approved_document() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.status <> 'draft' AND (NEW.code,NEW.title,NEW.kind,NEW.version,NEW.body,NEW.approved_by,NEW.approved_at) IS DISTINCT FROM (OLD.code,OLD.title,OLD.kind,OLD.version,OLD.body,OLD.approved_by,OLD.approved_at) THEN
  RAISE EXCEPTION 'An approved document cannot be changed. Write a new version.'; END IF; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_keep_approved_document ON controlled_documents;
CREATE TRIGGER trg_keep_approved_document BEFORE UPDATE ON controlled_documents FOR EACH ROW EXECUTE FUNCTION keep_approved_document();
DO $$ BEGIN
 ALTER TABLE customer_feedback ENABLE ROW LEVEL SECURITY; ALTER TABLE customer_feedback FORCE ROW LEVEL SECURITY;
 DROP POLICY IF EXISTS governance_tenant ON customer_feedback;
 CREATE POLICY governance_tenant ON customer_feedback USING (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id',true),'')::uuid);
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qa_app_user') THEN GRANT SELECT,INSERT,UPDATE ON customer_feedback TO qa_app_user; REVOKE DELETE ON customer_feedback FROM qa_app_user; END IF;
END $$;`;

/** Each index matches a lookup the app makes. Without them every one of these reads the whole table. */
const INDEXES: [table: string, columns: string][] = [
  ["audit_logs", "tenant_id, created_at DESC"], ["audit_logs", "entity_id, entity_type"],
  ["sessions", "user_id"], ["sessions", "expires_at"], ["tenant_memberships", "user_id"], ["password_reset_tokens", "user_id"], ["user_floor_assignments", "user_id"], ["factory_departments", "floor_id"],
  ["products", "tenant_id, category_id"], ["products", "tenant_id, created_at DESC, id"], ["product_drawings", "product_id"],
  ["production_orders", "tenant_id, created_at DESC, id"], ["production_orders", "tenant_id, status"], ["production_orders", "tenant_id, target_dispatch_date"], ["production_orders", "customer_id"],
  ["production_order_items", "order_id"], ["production_order_items", "tenant_id, created_at"], ["production_order_items", "product_id"],
  ["production_logs", "order_item_id"], ["production_stage_tasks", "order_item_id"],
  ["qc_checklists", "tenant_id, category_id, stage"], ["qc_sampling_rules", "tenant_id"],
  ["qc_inspections", "tenant_id, stage, created_at DESC"], ["qc_inspections", "tenant_id, status"], ["qc_inspections", "order_item_id, stage"], ["qc_inspections", "order_id"], ["qc_inspections", "product_id"], ["qc_inspections", "inspector_id, status"], ["qc_inspections", "parent_inspection_id"], ["qc_inspections", "rework_order_id"],
  ["qc_inspection_items", "inspection_id"], ["qc_defects", "inspection_id"],
  ["qc_evidence", "inspection_id"], ["qc_evidence", "defect_id"], ["qc_evidence", "rework_order_id"], ["qc_evidence", "tenant_id, server_received_at DESC"],
  ["rework_orders", "tenant_id, created_at DESC"], ["rework_orders", "tenant_id, rework_status"], ["rework_orders", "order_item_id"], ["rework_orders", "original_inspection_id"], ["rework_orders", "reinspection_id"], ["rework_orders", "defect_id"], ["rework_orders", "assigned_to_user_id"], ["rework_orders", "order_id"],
  ["rework_events", "rework_order_id"],
  ["qc_rejections", "tenant_id, created_at DESC"], ["qc_rejections", "order_item_id"], ["qc_rejections", "inspection_id"], ["qc_rejections", "defect_id"],
  ["qc_dispatch_clearances", "tenant_id, cleared_at DESC"], ["qc_dispatch_clearances", "order_item_id"], ["qc_dispatch_clearances", "inspection_id"], ["qc_dispatch_clearances", "order_id"],
  ["qc_dispatch_shipments", "tenant_id, dispatched_at DESC"], ["qc_dispatch_shipments", "clearance_id"],
  ["quality_cases", "parent_id"], ["quality_cases", "order_id"], ["quality_cases", "product_id"], ["quality_case_actions", "owner_id"], ["quality_notifications", "case_id"],
  ["manufacturing_plans", "tenant_id, created_at DESC, id"], ["manufacturing_plans", "assigned_to"], ["manufacturing_plans", "supplier_id"], ["manufacturing_hardware", "supplier_id"],
];
export const INDEX_DDL = INDEXES.map(([table, columns]) => `CREATE INDEX IF NOT EXISTS ix_${table}_${columns.replace(/ DESC/g, "").replace(/, /g, "_")} ON ${table} (${columns});`).join("\n")
  // Unsent alerts are looked for every five minutes; only the waiting ones are kept in this index.
  + "\nCREATE INDEX IF NOT EXISTS ix_quality_notifications_waiting ON quality_notifications (tenant_id, created_at) WHERE sent_at IS NULL;";
