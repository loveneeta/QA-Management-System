import { QUALITY_DDL } from "./quality_schema";
import { FEATURE_DDL } from "./feature_schema";
import { M16_SECURITY_DDL } from "./m16_security_schema";
import { MANUFACTURING_DDL } from "./manufacturing_schema";
import { SCOPE_DDL } from "./scope_schema";
import { INDEX_DDL, QUALITY_SYSTEM_DDL } from "./quality_system_schema";
import { SAMPLING_DDL } from './sampling_schema';
import { OPERATIONS_DDL } from './operations_schema';
import type { Client } from "pg";

export const CANONICAL_DDL = `
-- ============================================================================
-- QA MANAGEMENT SYSTEM — CANONICAL DATABASE SCHEMA (M1 - M13 + REALTIME)
-- ============================================================================

-- 1. Core Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Companies (Tenants Master)
CREATE TABLE IF NOT EXISTS companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(30) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  domain VARCHAR(255),
  logo_url VARCHAR(255),
  watermark_text VARCHAR(100),
  address TEXT,
  phone VARCHAR(50),
  email VARCHAR(255),
  storage_allocation_mb INTEGER NOT NULL DEFAULT 5120,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure watermark_text and other extended columns exist if table previously existed
ALTER TABLE companies ADD COLUMN IF NOT EXISTS logo_url VARCHAR(255);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS watermark_text VARCHAR(100);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS storage_allocation_mb INTEGER NOT NULL DEFAULT 5120;

-- 3. Users Master
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  phone VARCHAR(50),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'suspended', 'disabled')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret VARCHAR(255),
  terms_accepted_at TIMESTAMPTZ,
  terms_version VARCHAR(20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Roles Master
CREATE TABLE IF NOT EXISTS roles (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Tenant Memberships
CREATE TABLE IF NOT EXISTS tenant_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id VARCHAR(50) NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_user UNIQUE(tenant_id, user_id)
);

-- 6. Factory Floors
CREATE TABLE IF NOT EXISTS factory_floors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_floor_code UNIQUE(tenant_id, code)
);

-- 7. Factory Departments
CREATE TABLE IF NOT EXISTS factory_departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_dept_code UNIQUE(tenant_id, code)
);
ALTER TABLE factory_departments ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE factory_departments ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';

-- 8. User Floor Assignments
CREATE TABLE IF NOT EXISTS user_floor_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  floor_id UUID NOT NULL REFERENCES factory_floors(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_user_floor UNIQUE(tenant_id, user_id, floor_id)
);

-- 9. User Sessions
CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES companies(id) ON DELETE CASCADE,
  role_id VARCHAR(50) REFERENCES roles(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_agent TEXT,
  ip_address VARCHAR(45)
);

-- 10. Password Reset Tokens
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Audit Logs (Append-Only)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES companies(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(50),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id VARCHAR(100),
  changes JSONB,
  ip_address VARCHAR(45),
  correlation_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Product Categories
CREATE TABLE IF NOT EXISTS product_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_categories_tenant_code UNIQUE (tenant_id, code)
);

-- 13. Products
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id UUID REFERENCES product_categories(id) ON DELETE SET NULL,
  sku VARCHAR(100) NOT NULL,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  material VARCHAR(100),
  finish VARCHAR(100),
  length_mm INT,
  width_mm INT,
  height_mm INT,
  weight_kg NUMERIC(10, 3),
  tolerance_mm NUMERIC(5, 2),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_products_tenant_sku UNIQUE (tenant_id, sku)
);

-- 14. Product Drawings (CAD Specs)
CREATE TABLE IF NOT EXISTS product_drawings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  drawing_number VARCHAR(100) NOT NULL,
  title VARCHAR(255) NOT NULL,
  version VARCHAR(20) NOT NULL DEFAULT 'v1.0',
  file_url TEXT NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_size_bytes INT NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  sha256_checksum VARCHAR(64) NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT true,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_product_drawings_version UNIQUE (tenant_id, product_id, version)
);

-- 15. Customers
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(255) NOT NULL,
  contact_email VARCHAR(255),
  phone VARCHAR(50),
  address TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_customers_tenant_code UNIQUE (tenant_id, code)
);

-- 16. Production Orders
CREATE TABLE IF NOT EXISTS production_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  order_number VARCHAR(100) NOT NULL,
  order_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  target_dispatch_date TIMESTAMPTZ NOT NULL,
  priority VARCHAR(20) NOT NULL DEFAULT 'standard',
  status VARCHAR(30) NOT NULL DEFAULT 'draft',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_production_orders_tenant_number UNIQUE (tenant_id, order_number)
);

-- 17. Production Order Items
CREATE TABLE IF NOT EXISTS production_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  ordered_quantity INT NOT NULL CHECK (ordered_quantity > 0),
  batch_number VARCHAR(100),
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  final_qc_cleared_quantity INTEGER NOT NULL DEFAULT 0 CHECK (final_qc_cleared_quantity >= 0),
  dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE production_order_items ALTER COLUMN batch_number DROP NOT NULL;
ALTER TABLE production_order_items ADD COLUMN IF NOT EXISTS final_qc_cleared_quantity INTEGER NOT NULL DEFAULT 0 CHECK (final_qc_cleared_quantity >= 0);
ALTER TABLE production_order_items ADD COLUMN IF NOT EXISTS dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0);

-- 18. QC Checklists
CREATE TABLE IF NOT EXISTS qc_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id UUID REFERENCES product_categories(id) ON DELETE CASCADE,
  product_id UUID REFERENCES products(id) ON DELETE CASCADE,
  stage VARCHAR(30) NOT NULL DEFAULT 'inline',
  title VARCHAR(255) NOT NULL,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. QC Sampling Rules
CREATE TABLE IF NOT EXISTS qc_sampling_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  stage VARCHAR(30) NOT NULL DEFAULT 'midline' CHECK (stage IN ('midline', 'final')),
  name VARCHAR(100) NOT NULL,
  rule_type VARCHAR(30) NOT NULL CHECK (
    rule_type IN ('fixed_quantity', 'percentage', 'batch', 'milestone', 'manual')
  ),
  fixed_quantity INTEGER CHECK (fixed_quantity IS NULL OR fixed_quantity > 0),
  percentage NUMERIC(5, 2) CHECK (percentage IS NULL OR (percentage > 0 AND percentage <= 100)),
  batch_sample_size INTEGER CHECK (batch_sample_size IS NULL OR batch_sample_size > 0),
  milestone_percentage INTEGER CHECK (milestone_percentage IS NULL OR (milestone_percentage > 0 AND milestone_percentage <= 100)),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. QC Polishing Sequences
CREATE TABLE IF NOT EXISTS qc_polishing_sequences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES products(id) ON DELETE CASCADE,
  step_number INTEGER NOT NULL CHECK (step_number >= 1),
  step_name VARCHAR(100) NOT NULL,
  process_type VARCHAR(50) NOT NULL DEFAULT 'polishing' CHECK (
    process_type IN ('sanding', 'staining', 'sealing', 'coating', 'polishing', 'buffing')
  ),
  grit_or_material VARCHAR(100),
  cure_time_hours NUMERIC(4, 1) DEFAULT 0,
  inspection_criteria TEXT NOT NULL,
  is_mandatory BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_tenant_product_polishing_step') THEN
    ALTER TABLE qc_polishing_sequences ADD CONSTRAINT uq_tenant_product_polishing_step UNIQUE NULLS NOT DISTINCT (tenant_id, product_id, step_number);
  END IF;
END $$;

-- 21. QC Inspections Master
CREATE TABLE IF NOT EXISTS qc_inspections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  stage VARCHAR(30) NOT NULL DEFAULT 'inline',
  order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE RESTRICT,
  order_item_id UUID NOT NULL REFERENCES production_order_items(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  drawing_id UUID REFERENCES product_drawings(id) ON DELETE SET NULL,
  inspector_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
  department_id UUID REFERENCES factory_departments(id) ON DELETE SET NULL,
  inspection_number VARCHAR(100) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'draft',
  inspected_quantity INT NOT NULL DEFAULT 5,
  accepted_quantity INT NOT NULL DEFAULT 0,
  rework_quantity INT NOT NULL DEFAULT 0,
  rejected_quantity INT NOT NULL DEFAULT 0,
  notes TEXT,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  parent_inspection_id UUID REFERENCES qc_inspections(id),
  rework_order_id UUID,
  is_reinspection BOOLEAN NOT NULL DEFAULT FALSE,
  sampling_rule_type VARCHAR(30) CHECK (
    sampling_rule_type IS NULL OR 
    sampling_rule_type IN ('fixed_quantity', 'percentage', 'batch', 'milestone', 'manual')
  ),
  sampling_rule_id UUID REFERENCES qc_sampling_rules(id),
  sampling_reason TEXT,
  production_progress_pct INTEGER CHECK (
    production_progress_pct IS NULL OR 
    (production_progress_pct >= 0 AND production_progress_pct <= 100)
  ),
  polishing_sequence_id UUID REFERENCES qc_polishing_sequences(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_inspections_tenant_number UNIQUE (tenant_id, inspection_number),
  CONSTRAINT chk_inspection_quantities CHECK (
    inspected_quantity >= 0 AND accepted_quantity >= 0 AND rework_quantity >= 0 AND rejected_quantity >= 0
  )
);
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS parent_inspection_id UUID REFERENCES qc_inspections(id);
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS rework_order_id UUID;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS is_reinspection BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS sampling_rule_type VARCHAR(30);
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS sampling_rule_id UUID REFERENCES qc_sampling_rules(id);
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS sampling_reason TEXT;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS production_progress_pct INTEGER;
ALTER TABLE qc_inspections ADD COLUMN IF NOT EXISTS polishing_sequence_id UUID REFERENCES qc_polishing_sequences(id);

-- 22. QC Inspection Items
CREATE TABLE IF NOT EXISTS qc_inspection_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
  piece_number INT NOT NULL DEFAULT 1 CHECK (piece_number >= 1),
  item_name VARCHAR(255) NOT NULL,
  item_type VARCHAR(50) NOT NULL DEFAULT 'checklist',
  result VARCHAR(20) NOT NULL DEFAULT 'pass' CHECK (result IN ('pass', 'fail', 'na')),
  measured_value NUMERIC(8, 2),
  nominal_value NUMERIC(8, 2),
  tolerance_mm NUMERIC(5, 2),
  unit VARCHAR(20) DEFAULT 'mm',
  remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE qc_inspection_items DROP CONSTRAINT IF EXISTS qc_inspection_items_piece_number_check;
ALTER TABLE qc_inspection_items ADD CONSTRAINT qc_inspection_items_piece_number_check CHECK (piece_number >= 1);

-- 23. QC Defects
CREATE TABLE IF NOT EXISTS qc_defects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
  piece_number INT NOT NULL DEFAULT 1 CHECK (piece_number >= 1),
  defect_code VARCHAR(50) NOT NULL,
  defect_category VARCHAR(100) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'minor' CHECK (severity IN ('minor', 'major', 'critical')),
  description TEXT NOT NULL,
  action_recommended VARCHAR(30) NOT NULL DEFAULT 'rework' CHECK (action_recommended IN ('rework', 'scrap_reject', 'concession')),
  cad_x NUMERIC(6, 2),
  cad_y NUMERIC(6, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE qc_defects DROP CONSTRAINT IF EXISTS qc_defects_piece_number_check;
ALTER TABLE qc_defects ADD CONSTRAINT qc_defects_piece_number_check CHECK (piece_number >= 1);

-- 24. Rework Orders
CREATE TABLE IF NOT EXISTS rework_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  rework_number VARCHAR(50) NOT NULL,
  original_inspection_id UUID NOT NULL REFERENCES qc_inspections(id),
  defect_id UUID REFERENCES qc_defects(id),
  order_id UUID NOT NULL REFERENCES production_orders(id),
  order_item_id UUID NOT NULL REFERENCES production_order_items(id),
  product_id UUID NOT NULL REFERENCES products(id),
  piece_number INTEGER,
  defect_category VARCHAR(100) NOT NULL,
  defect_description TEXT NOT NULL,
  defect_location VARCHAR(255),
  affected_quantity INTEGER NOT NULL DEFAULT 1 CHECK (affected_quantity >= 1),
  severity VARCHAR(20) NOT NULL DEFAULT 'major',
  department_id UUID REFERENCES factory_departments(id),
  assigned_to_user_id UUID REFERENCES users(id),
  assigned_date TIMESTAMPTZ,
  target_completion_date TIMESTAMPTZ,
  rework_status VARCHAR(50) NOT NULL DEFAULT 'open' CHECK (
    rework_status IN (
      'open', 'assigned', 'in_progress', 'completed', 
      'awaiting_reinspection', 'reinspection_passed', 'reinspection_failed', 
      'rejected', 'closed'
    )
  ),
  rework_notes TEXT,
  reinspection_id UUID REFERENCES qc_inspections(id),
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_rework_number UNIQUE (tenant_id, rework_number)
);

-- Link fk_qc_inspections_rework_order if not exists
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_qc_inspections_rework_order') THEN
    ALTER TABLE qc_inspections ADD CONSTRAINT fk_qc_inspections_rework_order FOREIGN KEY (rework_order_id) REFERENCES rework_orders(id);
  END IF;
END $$;

-- 25. Rework Events (Append-only event log)
CREATE TABLE IF NOT EXISTS rework_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  rework_order_id UUID NOT NULL REFERENCES rework_orders(id) ON DELETE CASCADE,
  from_status VARCHAR(50),
  to_status VARCHAR(50) NOT NULL,
  actor_id UUID NOT NULL REFERENCES users(id),
  action VARCHAR(50) NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. QC Rejections
CREATE TABLE IF NOT EXISTS qc_rejections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  rejection_number VARCHAR(50) NOT NULL,
  inspection_id UUID NOT NULL REFERENCES qc_inspections(id),
  defect_id UUID REFERENCES qc_defects(id),
  order_id UUID NOT NULL REFERENCES production_orders(id),
  order_item_id UUID NOT NULL REFERENCES production_order_items(id),
  product_id UUID NOT NULL REFERENCES products(id),
  piece_number INTEGER,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  rejected_quantity INTEGER NOT NULL DEFAULT 1 CHECK (rejected_quantity >= 1),
  reason TEXT NOT NULL DEFAULT '',
  defect_category VARCHAR(100),
  defect_description TEXT,
  severity VARCHAR(20) NOT NULL DEFAULT 'critical',
  disposition_status VARCHAR(50) NOT NULL DEFAULT 'pending_disposition' CHECK (
    disposition_status IN (
      'pending_disposition', 'scrap', 'return_to_vendor', 'downgrade', 'authorized_disposition'
    )
  ),
  disposition VARCHAR(50) DEFAULT 'quarantine',
  disposition_notes TEXT,
  dispositioned_by UUID REFERENCES users(id),
  dispositioned_at TIMESTAMPTZ,
  disposition_by UUID REFERENCES users(id),
  disposition_date TIMESTAMPTZ,
  quarantine_location VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_rejection_number UNIQUE (tenant_id, rejection_number)
);
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1);
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS reason TEXT NOT NULL DEFAULT '';
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS severity VARCHAR(20) NOT NULL DEFAULT 'critical';
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS disposition_status VARCHAR(50) NOT NULL DEFAULT 'pending_disposition';
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS disposition_notes TEXT;
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS dispositioned_by UUID REFERENCES users(id);
ALTER TABLE qc_rejections ADD COLUMN IF NOT EXISTS dispositioned_at TIMESTAMPTZ;

-- 27. QC Evidence Master
CREATE TABLE IF NOT EXISTS qc_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
  order_id UUID REFERENCES production_orders(id) ON DELETE SET NULL,
  order_item_id UUID REFERENCES production_order_items(id) ON DELETE SET NULL,
  piece_number INT CHECK (piece_number >= 1),
  defect_id UUID REFERENCES qc_defects(id) ON DELETE SET NULL,
  inspection_item_id UUID REFERENCES qc_inspection_items(id) ON DELETE SET NULL,
  rework_order_id UUID REFERENCES rework_orders(id) ON DELETE SET NULL,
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
ALTER TABLE qc_evidence ADD COLUMN IF NOT EXISTS rework_order_id UUID REFERENCES rework_orders(id) ON DELETE SET NULL;

-- 28. QC Dispatch Clearances
CREATE TABLE IF NOT EXISTS qc_dispatch_clearances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  clearance_number VARCHAR(50) NOT NULL,
  inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE RESTRICT,
  order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE RESTRICT,
  order_item_id UUID NOT NULL REFERENCES production_order_items(id) ON DELETE RESTRICT,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  approved_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  cleared_quantity INTEGER NOT NULL CHECK (cleared_quantity > 0),
  dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0 AND dispatched_quantity <= cleared_quantity),
  status VARCHAR(50) NOT NULL DEFAULT 'eligible' CHECK (
    status IN ('eligible', 'partially_dispatched', 'dispatched', 'revoked')
  ),
  packaging_verified BOOLEAN NOT NULL DEFAULT FALSE,
  labeling_verified BOOLEAN NOT NULL DEFAULT FALSE,
  customer_requirements_verified BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  cleared_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_clearance_number UNIQUE (tenant_id, clearance_number)
);

-- 29. QC Dispatch Shipments
CREATE TABLE IF NOT EXISTS qc_dispatch_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  clearance_id UUID NOT NULL REFERENCES qc_dispatch_clearances(id) ON DELETE CASCADE,
  shipment_number VARCHAR(50) NOT NULL,
  waybill_or_tracking VARCHAR(100),
  carrier_name VARCHAR(100),
  quantity_shipped INTEGER NOT NULL CHECK (quantity_shipped > 0),
  destination_address TEXT,
  dispatched_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_shipment_number UNIQUE (tenant_id, shipment_number)
);

-- 30. Rate Limit Entries (Multi-Instance Atomic Rate Limiter)
CREATE TABLE IF NOT EXISTS rate_limit_entries (
  key VARCHAR(255) PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 1,
  window_start_ms BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

-- 31. Live Messages (Neon Realtime - Primary key, RLS disabled)
CREATE TABLE IF NOT EXISTS live_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel VARCHAR(100) NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- FUNCTIONS & TRIGGERS
-- ============================================================================

-- A. Audit log immutability trigger
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only. Modification and deletion are prohibited by security policy.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- B. Evidence cross-tenant consistency trigger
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

-- C. Evidence immutability trigger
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
FOR EACH ROW EXECUTE FUNCTION prevent_evidence_modification_or_deletion();

-- D. Inspection quantities invariant trigger
CREATE OR REPLACE FUNCTION validate_inspection_quantity_invariant()
RETURNS TRIGGER AS $$
BEGIN
  -- When inspection is submitted or completed, sum of dispositioned quantities must equal inspected quantity
  IF NEW.status IN ('submitted', 'under_review', 'approved', 'rework_required', 'rejected') THEN
    IF (NEW.accepted_quantity + NEW.rework_quantity + NEW.rejected_quantity) <> NEW.inspected_quantity THEN
      RAISE EXCEPTION 'Quantity Invariant Violation: accepted (%) + rework (%) + rejected (%) must equal inspected quantity (%)',
        NEW.accepted_quantity, NEW.rework_quantity, NEW.rejected_quantity, NEW.inspected_quantity;
    END IF;
  ELSE
    IF (NEW.accepted_quantity + NEW.rework_quantity + NEW.rejected_quantity) > NEW.inspected_quantity THEN
      RAISE EXCEPTION 'Quantity Invariant Violation: accepted (%) + rework (%) + rejected (%) cannot exceed inspected quantity (%)',
        NEW.accepted_quantity, NEW.rework_quantity, NEW.rejected_quantity, NEW.inspected_quantity;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_inspection_quantities ON qc_inspections;
DROP TRIGGER IF EXISTS trg_validate_inspection_quantity_invariant ON qc_inspections;
CREATE TRIGGER trg_validate_inspection_quantity_invariant
  BEFORE INSERT OR UPDATE ON qc_inspections
  FOR EACH ROW
  EXECUTE FUNCTION validate_inspection_quantity_invariant();

-- E1. Rework cross-tenant consistency trigger
CREATE OR REPLACE FUNCTION validate_rework_tenant_consistency()
RETURNS TRIGGER AS $$
DECLARE
  v_inspection_tenant UUID;
BEGIN
  SELECT tenant_id INTO v_inspection_tenant
  FROM qc_inspections
  WHERE id = NEW.original_inspection_id;

  IF v_inspection_tenant IS NULL OR v_inspection_tenant != NEW.tenant_id THEN
    RAISE EXCEPTION 'Cross-tenant violation: original inspection % does not belong to tenant %',
      NEW.original_inspection_id, NEW.tenant_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_rework_tenant ON rework_orders;
CREATE TRIGGER trg_validate_rework_tenant
BEFORE INSERT OR UPDATE ON rework_orders
FOR EACH ROW
EXECUTE FUNCTION validate_rework_tenant_consistency();

-- E2. Rejection cross-tenant consistency trigger
CREATE OR REPLACE FUNCTION validate_rejection_tenant_consistency()
RETURNS TRIGGER AS $$
DECLARE
  v_inspection_tenant UUID;
BEGIN
  SELECT tenant_id INTO v_inspection_tenant
  FROM qc_inspections
  WHERE id = NEW.inspection_id;

  IF v_inspection_tenant IS NULL OR v_inspection_tenant != NEW.tenant_id THEN
    RAISE EXCEPTION 'Cross-tenant violation: inspection % does not belong to tenant %',
      NEW.inspection_id, NEW.tenant_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_rejection_tenant ON qc_rejections;
CREATE TRIGGER trg_validate_rejection_tenant
BEFORE INSERT OR UPDATE ON qc_rejections
FOR EACH ROW
EXECUTE FUNCTION validate_rejection_tenant_consistency();

-- E3. Midline manual sampling reason trigger
CREATE OR REPLACE FUNCTION validate_midline_manual_sampling_reason()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.stage = 'midline' AND NEW.sampling_rule_type = 'manual' THEN
    IF NEW.sampling_reason IS NULL OR TRIM(NEW.sampling_reason) = '' THEN
      RAISE EXCEPTION 'Mandatory requirement: Manual sampling quantity requires a recorded reason justification.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_manual_sampling_reason ON qc_inspections;
CREATE TRIGGER trg_validate_manual_sampling_reason
BEFORE INSERT OR UPDATE ON qc_inspections
FOR EACH ROW
EXECUTE FUNCTION validate_midline_manual_sampling_reason();

-- E4. Cross-tenant consistency trigger for sampling rules & polishing sequences
CREATE OR REPLACE FUNCTION validate_sampling_tenant_consistency()
RETURNS TRIGGER AS $$
DECLARE
  v_rule_tenant UUID;
  v_seq_tenant UUID;
BEGIN
  IF NEW.sampling_rule_id IS NOT NULL THEN
    SELECT tenant_id INTO v_rule_tenant FROM qc_sampling_rules WHERE id = NEW.sampling_rule_id;
    IF v_rule_tenant IS NULL OR v_rule_tenant != NEW.tenant_id THEN
      RAISE EXCEPTION 'Cross-tenant violation: sampling rule % does not belong to tenant %',
        NEW.sampling_rule_id, NEW.tenant_id;
    END IF;
  END IF;

  IF NEW.polishing_sequence_id IS NOT NULL THEN
    SELECT tenant_id INTO v_seq_tenant FROM qc_polishing_sequences WHERE id = NEW.polishing_sequence_id;
    IF v_seq_tenant IS NULL OR v_seq_tenant != NEW.tenant_id THEN
      RAISE EXCEPTION 'Cross-tenant violation: polishing sequence % does not belong to tenant %',
        NEW.polishing_sequence_id, NEW.tenant_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_sampling_tenant ON qc_inspections;
CREATE TRIGGER trg_validate_sampling_tenant
BEFORE INSERT OR UPDATE ON qc_inspections
FOR EACH ROW
EXECUTE FUNCTION validate_sampling_tenant_consistency();

-- E. Rework events immutability trigger
CREATE OR REPLACE FUNCTION prevent_rework_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Rework event history is append-only. Modification and deletion are prohibited by security policy.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_rework_event_mutation ON rework_events;
CREATE TRIGGER trg_prevent_rework_event_mutation
BEFORE UPDATE OR DELETE ON rework_events
FOR EACH ROW EXECUTE FUNCTION prevent_rework_event_mutation();

-- F. Final QC Dispatch Eligibility Gate trigger
CREATE OR REPLACE FUNCTION enforce_final_qc_dispatch_eligibility()
RETURNS TRIGGER AS $$
DECLARE
  v_stage VARCHAR(30);
  v_status VARCHAR(50);
  v_accepted INT;
  v_insp_tenant UUID;
BEGIN
  SELECT stage, status, accepted_quantity, tenant_id
  INTO v_stage, v_status, v_accepted, v_insp_tenant
  FROM qc_inspections
  WHERE id = NEW.inspection_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Associated inspection not found.';
  END IF;

  IF v_insp_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'Cross-tenant violation: Clearance tenant (%) does not match Inspection tenant (%).', NEW.tenant_id, v_insp_tenant;
  END IF;

  IF v_stage <> 'final' THEN
    RAISE EXCEPTION 'Dispatch clearance requires Final QC stage inspection. Stage provided: %', v_stage;
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'Dispatch clearance requires approved inspection status. Status provided: %', v_status;
  END IF;

  IF NEW.cleared_quantity > v_accepted THEN
    RAISE EXCEPTION 'Cleared quantity (%) cannot exceed inspection accepted quantity (%).', NEW.cleared_quantity, v_accepted;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_final_qc_dispatch_eligibility ON qc_dispatch_clearances;
CREATE TRIGGER trg_enforce_final_qc_dispatch_eligibility
BEFORE INSERT ON qc_dispatch_clearances
FOR EACH ROW EXECUTE FUNCTION enforce_final_qc_dispatch_eligibility();

-- G. Shipment dispatch validation and synchronization trigger
CREATE OR REPLACE FUNCTION validate_dispatch_shipment_quantity()
RETURNS TRIGGER AS $$
DECLARE
  v_cleared_qty INT;
  v_already_shipped INT;
  v_new_total INT;
  v_clearance_tenant UUID;
  v_order_item_id UUID;
  v_order_id UUID;
BEGIN
  -- Lock clearance row for update
  SELECT cleared_quantity, tenant_id, order_item_id, order_id
  INTO v_cleared_qty, v_clearance_tenant, v_order_item_id, v_order_id
  FROM qc_dispatch_clearances
  WHERE id = NEW.clearance_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispatch clearance not found.';
  END IF;

  IF v_clearance_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'Tenant mismatch on dispatch shipment.';
  END IF;

  -- Compute already shipped quantity for this clearance
  SELECT COALESCE(SUM(quantity_shipped), 0)::INT
  INTO v_already_shipped
  FROM qc_dispatch_shipments
  WHERE clearance_id = NEW.clearance_id;

  v_new_total := v_already_shipped + NEW.quantity_shipped;

  IF v_new_total > v_cleared_qty THEN
    RAISE EXCEPTION 'Quantity Invariant Violation: Total shipped (%) would exceed cleared eligible quantity (%). Remaining: %',
      v_new_total, v_cleared_qty, (v_cleared_qty - v_already_shipped);
  END IF;

  -- Update qc_dispatch_clearances dispatched_quantity and status
  UPDATE qc_dispatch_clearances
  SET dispatched_quantity = v_new_total,
      status = CASE WHEN v_new_total = v_cleared_qty THEN 'dispatched' ELSE 'partially_dispatched' END,
      updated_at = NOW()
  WHERE id = NEW.clearance_id;

  -- Update production_order_items dispatched_quantity
  UPDATE production_order_items
  SET dispatched_quantity = dispatched_quantity + NEW.quantity_shipped
  WHERE id = v_order_item_id AND tenant_id = NEW.tenant_id;

  -- Check if all items in the production order have been dispatched
  PERFORM 1 FROM production_orders WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
  IF NOT EXISTS (
    SELECT 1 FROM production_order_items
    WHERE order_id = v_order_id AND tenant_id = NEW.tenant_id AND dispatched_quantity < ordered_quantity
  ) THEN
    UPDATE production_orders
    SET status = 'completed', updated_at = NOW()
    WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
  ELSE
    UPDATE production_orders
    SET status = 'partially_dispatched', updated_at = NOW()
    WHERE id = v_order_id AND tenant_id = NEW.tenant_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_dispatch_shipment_quantity ON qc_dispatch_shipments;
CREATE TRIGGER trg_validate_dispatch_shipment_quantity
BEFORE INSERT ON qc_dispatch_shipments
FOR EACH ROW
EXECUTE FUNCTION validate_dispatch_shipment_quantity();

DROP TRIGGER IF EXISTS trg_update_clearance_and_order_dispatch ON qc_dispatch_shipments;
`;

export const RLS_POLICY_DDL = `
-- 1. companies
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS companies_select_policy ON companies;
CREATE POLICY companies_select_policy ON companies FOR SELECT
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);
DROP POLICY IF EXISTS companies_update_policy ON companies;
CREATE POLICY companies_update_policy ON companies FOR UPDATE
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);
DROP POLICY IF EXISTS companies_insert_policy ON companies;
CREATE POLICY companies_insert_policy ON companies FOR INSERT
  WITH CHECK (COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 2. tenant_memberships
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tm_tenant_isolation ON tenant_memberships;
CREATE POLICY tm_tenant_isolation ON tenant_memberships FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 3. factory_floors
ALTER TABLE factory_floors ENABLE ROW LEVEL SECURITY;
ALTER TABLE factory_floors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ff_tenant_isolation ON factory_floors;
CREATE POLICY ff_tenant_isolation ON factory_floors FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 4. factory_departments
ALTER TABLE factory_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE factory_departments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fd_tenant_isolation ON factory_departments;
CREATE POLICY fd_tenant_isolation ON factory_departments FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 5. user_floor_assignments
ALTER TABLE user_floor_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_floor_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ufa_tenant_isolation ON user_floor_assignments;
CREATE POLICY ufa_tenant_isolation ON user_floor_assignments FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 6. product_categories
ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_categories FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_product_categories ON product_categories;
CREATE POLICY tenant_isolation_product_categories ON product_categories FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 7. products
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_products ON products;
CREATE POLICY tenant_isolation_products ON products FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 8. product_drawings
ALTER TABLE product_drawings ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_drawings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_product_drawings ON product_drawings;
CREATE POLICY tenant_isolation_product_drawings ON product_drawings FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 9. customers
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_customers ON customers;
CREATE POLICY tenant_isolation_customers ON customers FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 10. production_orders
ALTER TABLE production_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_production_orders ON production_orders;
CREATE POLICY tenant_isolation_production_orders ON production_orders FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 11. production_order_items
ALTER TABLE production_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_order_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_production_order_items ON production_order_items;
CREATE POLICY tenant_isolation_production_order_items ON production_order_items FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 12. qc_checklists
ALTER TABLE qc_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_checklists FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_checklists ON qc_checklists;
CREATE POLICY tenant_isolation_qc_checklists ON qc_checklists FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 13. qc_sampling_rules
ALTER TABLE qc_sampling_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_sampling_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_sampling_rules ON qc_sampling_rules;
CREATE POLICY tenant_isolation_qc_sampling_rules ON qc_sampling_rules FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 14. qc_polishing_sequences
ALTER TABLE qc_polishing_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_polishing_sequences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_polishing_sequences ON qc_polishing_sequences;
CREATE POLICY tenant_isolation_qc_polishing_sequences ON qc_polishing_sequences FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 15. qc_inspections
ALTER TABLE qc_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_inspections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_inspections ON qc_inspections;
CREATE POLICY tenant_isolation_qc_inspections ON qc_inspections FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 16. qc_inspection_items
ALTER TABLE qc_inspection_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_inspection_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_inspection_items ON qc_inspection_items;
CREATE POLICY tenant_isolation_qc_inspection_items ON qc_inspection_items FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 17. qc_defects
ALTER TABLE qc_defects ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_defects FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_defects ON qc_defects;
CREATE POLICY tenant_isolation_qc_defects ON qc_defects FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 18. rework_orders
ALTER TABLE rework_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE rework_orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_rework_orders ON rework_orders;
CREATE POLICY tenant_isolation_rework_orders ON rework_orders FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 19. rework_events
ALTER TABLE rework_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE rework_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_rework_events ON rework_events;
CREATE POLICY tenant_isolation_rework_events ON rework_events FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 20. qc_rejections
ALTER TABLE qc_rejections ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_rejections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_rejections ON qc_rejections;
CREATE POLICY tenant_isolation_qc_rejections ON qc_rejections FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 21. qc_evidence
ALTER TABLE qc_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_evidence FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qc_evidence_tenant_policy ON qc_evidence;
CREATE POLICY qc_evidence_tenant_policy ON qc_evidence FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 22. qc_dispatch_clearances
ALTER TABLE qc_dispatch_clearances ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_dispatch_clearances FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_dispatch_clearances ON qc_dispatch_clearances;
CREATE POLICY tenant_isolation_qc_dispatch_clearances ON qc_dispatch_clearances FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 23. qc_dispatch_shipments
ALTER TABLE qc_dispatch_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE qc_dispatch_shipments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_qc_dispatch_shipments ON qc_dispatch_shipments;
CREATE POLICY tenant_isolation_qc_dispatch_shipments ON qc_dispatch_shipments FOR ALL
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);

-- 24. audit_logs (SELECT isolated by tenant; INSERT append-only; UPDATE/DELETE fail)
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS al_tenant_isolation ON audit_logs;
CREATE POLICY al_tenant_isolation ON audit_logs FOR SELECT
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true);
DROP POLICY IF EXISTS al_tenant_insert ON audit_logs;
CREATE POLICY al_tenant_insert ON audit_logs FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS al_tenant_update ON audit_logs;
CREATE POLICY al_tenant_update ON audit_logs FOR UPDATE USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS al_tenant_delete ON audit_logs;
CREATE POLICY al_tenant_delete ON audit_logs FOR DELETE USING (true);
`;

export const ROLES_SEED_DATA = [
  {
    id: "PLATFORM_SUPER_ADMIN",
    name: "Platform Super Admin",
    description: "Platform operations and tenant provisioning. No routine access to tenant QC evidence.",
    permissions: ["platform:manage_tenants", "platform:view_system_logs"],
  },
  {
    id: "COMPANY_ADMIN",
    name: "Company Admin",
    description: "Tenant administrator managing tenant users, memberships, floor hierarchy, and settings.",
    permissions: ["company:manage_users", "company:manage_settings", "company:view_all", "company:manage_floors"],
  },
  {
    id: "QA_MANAGER",
    name: "QA Manager",
    description: "Manages QC templates, reviews inspections, oversees rework/rejections, analytics, and CAPA.",
    permissions: ["qc:create", "qc:read", "qc:update", "qc:approve", "qc:manage_templates", "rework:manage", "reports:view"],
  },
  {
    id: "QA_INSPECTOR",
    name: "QA Inspector",
    description: "Performs assigned inspections, tests, live camera evidence capture, recommends rework/rejection.",
    permissions: ["qc:create_assigned", "qc:read_assigned", "qc:update_assigned", "evidence:capture", "rework:recommend"],
  },
  {
    id: "PRODUCTION_SUPERVISOR",
    name: "Production Supervisor",
    description: "Views assigned floor/line QC results, responds to rework orders, updates rework status.",
    permissions: ["qc:read_assigned", "rework:update_assigned", "production:view_clearance"],
  },
  {
    id: "EMPLOYEE_REPORTER",
    name: "Employee Reporter",
    description: "Submits floor complaints and quality issues; views own reported statuses.",
    permissions: ["complaint:create", "complaint:read_own"],
  },
  {
    id: "AUDITOR",
    name: "Auditor / Read Only",
    description: "Read-only access to approved inspections, reports, and append-only audit trail.",
    permissions: ["audit:read", "reports:read", "qc:read_all"],
  },
  {
    id: "INTEGRATION_SERVICE",
    name: "Integration Service",
    description: "Explicit tenant and endpoint scope for verified external webhook and sync integrations.",
    permissions: ["integration:sync"],
  },
];

export async function applyCanonicalSchema(client: Client) {
  console.log("Applying Canonical Schema DDL (Tables, Indexes, Triggers)...");
  await client.query(CANONICAL_DDL);
  await client.query(QUALITY_DDL);
  await client.query(FEATURE_DDL);
  await client.query(M16_SECURITY_DDL);

  console.log("Applying Row Level Security (RLS) Policies...");
  await client.query(RLS_POLICY_DDL);

  console.log("Seeding baseline roles...");
  for (const r of ROLES_SEED_DATA) {
    await client.query(
      `
      INSERT INTO roles (id, name, description, permissions)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        permissions = EXCLUDED.permissions;
    `,
      [r.id, r.name, r.description, JSON.stringify(r.permissions)]
    );
  }

  // Grant privileges to qa_app_user if role exists
  await client.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qa_app_user') THEN
        GRANT USAGE ON SCHEMA public TO qa_app_user;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qa_app_user;
        REVOKE UPDATE, DELETE ON quality_case_events FROM qa_app_user;
        REVOKE UPDATE, DELETE ON qc_evidence FROM qa_app_user;
        REVOKE UPDATE, DELETE ON quality_case_evidence, qc_photo_templates, qc_test_templates, whatsapp_channels FROM qa_app_user;
        GRANT UPDATE (enabled) ON whatsapp_channels TO qa_app_user;
        REVOKE UPDATE, DELETE ON qc_checklist_versions, quality_cost_entries FROM qa_app_user;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qa_app_user;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qa_app_user;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO qa_app_user;
      END IF;
    END
    $$;
  `);

  await client.query(MANUFACTURING_DDL);
  await client.query(SAMPLING_DDL);
  await client.query(OPERATIONS_DDL);
  await client.query(QUALITY_SYSTEM_DDL);
  await client.query(INDEX_DDL);
  await client.query(SCOPE_DDL);
  console.log("Canonical Schema successfully applied.");
}
