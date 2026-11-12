import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";

async function main() {
  console.log("=== Setting up Neon PostgreSQL Database for QA Management System ===");
  const client = await adminPool.connect();

  try {
    const versionRes = await client.query("SELECT version();");
    console.log("Connected to:", versionRes.rows[0].version);

    await client.query("BEGIN;");

    console.log("1. Enabling extensions...");
    await client.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);
    await client.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);

    console.log("2. Creating Core Tables (M1-M3)...");
    await client.query(`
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

      CREATE TABLE IF NOT EXISTS roles (
        id VARCHAR(50) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        description TEXT,
        permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tenant_memberships (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        role_id VARCHAR(50) NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_user UNIQUE(tenant_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS factory_floors (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(50) NOT NULL,
        description TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_floor_code UNIQUE(tenant_id, code)
      );

      CREATE TABLE IF NOT EXISTS factory_departments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(50) NOT NULL,
        description TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_dept_code UNIQUE(tenant_id, code)
      );

      CREATE TABLE IF NOT EXISTS user_floor_assignments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        floor_id UUID NOT NULL REFERENCES factory_floors(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_user_floor UNIQUE(tenant_id, user_id, floor_id)
      );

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

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash VARCHAR(64) NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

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

      CREATE TABLE IF NOT EXISTS product_categories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        code VARCHAR(50) NOT NULL,
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_product_categories_tenant_code UNIQUE (tenant_id, code)
      );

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
        tolerance_mm NUMERIC(5, 2) DEFAULT 2.00,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_products_tenant_sku UNIQUE (tenant_id, sku)
      );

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

      CREATE TABLE IF NOT EXISTS production_order_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        order_id UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        ordered_quantity INT NOT NULL CHECK (ordered_quantity > 0),
        batch_number VARCHAR(100),
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        final_qc_cleared_quantity INTEGER NOT NULL DEFAULT 0 CHECK (final_qc_cleared_quantity >= 0),
        dispatched_quantity INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_quantity >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    console.log("3. Creating QC and Manufacturing Stage Tables (M4-M8)...");
    await client.query(`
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
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_product_polishing_step UNIQUE (tenant_id, product_id, step_number)
      );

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
        parent_inspection_id UUID REFERENCES qc_inspections(id),
        rework_order_id UUID,
        is_reinspection BOOLEAN NOT NULL DEFAULT FALSE,
        sampling_rule_type VARCHAR(30),
        sampling_rule_id UUID REFERENCES qc_sampling_rules(id),
        sampling_reason TEXT,
        production_progress_pct INTEGER CHECK (production_progress_pct IS NULL OR (production_progress_pct >= 0 AND production_progress_pct <= 100)),
        polishing_sequence_id UUID REFERENCES qc_polishing_sequences(id),
        notes TEXT,
        submitted_at TIMESTAMPTZ,
        approved_at TIMESTAMPTZ,
        approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_inspections_tenant_number UNIQUE (tenant_id, inspection_number),
        CONSTRAINT chk_inspection_quantities CHECK (
          inspected_quantity >= 0 AND accepted_quantity >= 0 AND rework_quantity >= 0 AND rejected_quantity >= 0
        )
      );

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

      CREATE TABLE IF NOT EXISTS qc_rejections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
        rejection_number VARCHAR(50) NOT NULL,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id),
        defect_id UUID REFERENCES qc_defects(id),
        order_id UUID NOT NULL REFERENCES production_orders(id),
        order_item_id UUID NOT NULL REFERENCES production_order_items(id),
        product_id UUID NOT NULL REFERENCES products(id),
        quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
        reason TEXT NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'critical',
        disposition_status VARCHAR(50) NOT NULL DEFAULT 'pending_disposition' CHECK (
          disposition_status IN ('pending_disposition', 'scrap', 'return_to_vendor', 'downgrade', 'authorized_disposition')
        ),
        disposition_notes TEXT,
        dispositioned_by UUID REFERENCES users(id),
        dispositioned_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_tenant_rejection_number UNIQUE (tenant_id, rejection_number)
      );

      CREATE TABLE IF NOT EXISTS qc_evidence (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        inspection_id UUID NOT NULL REFERENCES qc_inspections(id) ON DELETE CASCADE,
        order_id UUID REFERENCES production_orders(id) ON DELETE SET NULL,
        order_item_id UUID REFERENCES production_order_items(id) ON DELETE SET NULL,
        piece_number INT CHECK (piece_number BETWEEN 1 AND 5),
        defect_id UUID REFERENCES qc_defects(id) ON DELETE SET NULL,
        rework_order_id UUID REFERENCES rework_orders(id) ON DELETE SET NULL,
        inspection_item_id UUID REFERENCES qc_inspection_items(id) ON DELETE SET NULL,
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

      CREATE TABLE IF NOT EXISTS rate_limit_entries (
        key VARCHAR(255) PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 1,
        window_start_ms BIGINT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
      );
    `);

    console.log("4. Creating Triggers (Audit, Evidence, Invariants)...");
    await client.query(`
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
    `);

    console.log("5. Seeding Baseline Roles...");
    const roles = [
      {
        id: "PLATFORM_SUPER_ADMIN",
        name: "Platform Super Admin",
        description: "Platform operations and tenant provisioning. No routine access to tenant QC evidence.",
        permissions: ["platform:manage_tenants", "platform:view_system_logs"]
      },
      {
        id: "COMPANY_ADMIN",
        name: "Company Admin",
        description: "Tenant administrator managing tenant users, memberships, floor hierarchy, and settings.",
        permissions: ["company:manage_users", "company:manage_settings", "company:view_all", "company:manage_floors"]
      },
      {
        id: "QA_MANAGER",
        name: "QA Manager",
        description: "Manages QC templates, reviews inspections, oversees rework/rejections, analytics, and CAPA.",
        permissions: ["qc:create", "qc:read", "qc:update", "qc:approve", "qc:manage_templates", "rework:manage", "reports:view"]
      },
      {
        id: "QA_INSPECTOR",
        name: "QA Inspector",
        description: "Performs assigned inspections, tests, live camera evidence capture, recommends rework/rejection.",
        permissions: ["qc:create_assigned", "qc:read_assigned", "qc:update_assigned", "evidence:capture", "rework:recommend"]
      },
      {
        id: "PRODUCTION_SUPERVISOR",
        name: "Production Supervisor",
        description: "Views assigned floor/line QC results, responds to rework orders, updates rework status.",
        permissions: ["qc:read_assigned", "rework:update_assigned", "production:view_clearance"]
      },
      {
        id: "EMPLOYEE_REPORTER",
        name: "Employee Reporter",
        description: "Submits floor complaints and quality issues; views own reported statuses.",
        permissions: ["complaint:create", "complaint:read_own"]
      },
      {
        id: "AUDITOR",
        name: "Auditor / Read Only",
        description: "Read-only access to approved inspections, reports, and append-only audit trail.",
        permissions: ["audit:read", "reports:read", "qc:read_all"]
      },
      {
        id: "INTEGRATION_SERVICE",
        name: "Integration Service",
        description: "Explicit tenant and endpoint scope for verified external webhook and sync integrations.",
        permissions: ["integration:sync"]
      }
    ];

    for (const r of roles) {
      await client.query(`
        INSERT INTO roles (id, name, description, permissions)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          permissions = EXCLUDED.permissions;
      `, [r.id, r.name, r.description, JSON.stringify(r.permissions)]);
    }

    console.log("6. Seeding Demo Companies and Users...");
    const comp1 = await client.query(`
      INSERT INTO companies (code, name, domain, watermark_text, address, phone, email, status, settings)
      VALUES ('NOBLE_CRAFTS', 'Noble Art & Craft House', 'noblecrafts.com', 'NOBLE ART & CRAFT - QC VERIFIED', 'Plot 42, Handicraft Export Zone, Jodhpur, Rajasthan 342001', '+91 291 2548900', 'quality@noblecrafts.com', 'active', '{"industry": "Furniture & Handicrafts"}')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenant1Id = comp1.rows[0].id;

    const comp2 = await client.query(`
      INSERT INTO companies (code, name, domain, watermark_text, address, phone, email, status, settings)
      VALUES ('HERITAGE_WOOD', 'Heritage Woodworks Ltd', 'heritagewood.com', 'HERITAGE WOODWORKS - QC INSPECTION', 'Sector 18, Industrial Area, Jaipur, Rajasthan 302013', '+91 141 4987100', 'qa@heritagewood.com', 'active', '{"industry": "Architectural Woodwork"}')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenant2Id = comp2.rows[0].id;

    const defaultPwHash = await hashPassword("Password123!");
    const superAdminPwHash = await hashPassword("SuperAdmin2026!");

    const u1 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('admin@noblecrafts.com', $1, 'Rajesh Sharma (Admin)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u1Id = u1.rows[0].id;

    const u2 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('inspector@noblecrafts.com', $1, 'Amit Kumar (Inspector)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u2Id = u2.rows[0].id;

    const u3 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('manager@heritagewood.com', $1, 'Priya Singh (QA Manager)', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [defaultPwHash]);
    const u3Id = u3.rows[0].id;

    const u4 = await client.query(`
      INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
      VALUES ('superadmin@platform.internal', $1, 'System Administrator', 'active', false)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      RETURNING id;
    `, [superAdminPwHash]);
    const u4Id = u4.rows[0].id;

    await client.query(`
      INSERT INTO tenant_memberships (tenant_id, user_id, role_id)
      VALUES 
        ($1, $2, 'COMPANY_ADMIN'),
        ($1, $3, 'QA_INSPECTOR'),
        ($4, $5, 'QA_MANAGER'),
        ($1, $6, 'PLATFORM_SUPER_ADMIN'),
        ($4, $6, 'PLATFORM_SUPER_ADMIN')
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;
    `, [tenant1Id, u1Id, u2Id, tenant2Id, u3Id, u4Id]);

    console.log("7. Seeding Factory Floors & Categories...");
    const fl1 = await client.query(`
      INSERT INTO factory_floors (tenant_id, name, code, description)
      VALUES ($1, 'Main Woodworking Floor', 'FLR-01', 'Primary joinery and assembly')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenant1Id]);
    const floor1Id = fl1.rows[0].id;

    await client.query(`
      INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
      VALUES 
        ($1, $2, 'Sanding & Pre-Polish Dept', 'DEP-SAN', 'Surface prep before primer and sealer coats'),
        ($1, $2, 'PU Spray Booth 1', 'DEP-PU1', 'Polyurethane top coat application')
      ON CONFLICT (tenant_id, code) DO NOTHING;
    `, [tenant1Id, floor1Id]);

    const cat1 = await client.query(`
      INSERT INTO product_categories (tenant_id, name, code, description)
      VALUES ($1, 'Dining Furniture', 'CAT-DIN', 'Handcrafted dining tables, chairs, and credenzas')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenant1Id]);
    const cat1Id = cat1.rows[0].id;

    const prd1 = await client.query(`
      INSERT INTO products (tenant_id, category_id, sku, name, description, material, finish, length_mm, width_mm, height_mm, tolerance_mm)
      VALUES ($1, $2, 'TBL-SHEESH-001', 'Royal Sheesham 8-Seater Dining Table', 'Solid Sheesham hardwood dining table with brass inlay accents', 'Sheesham Wood', 'Walnut Satin', 2400, 1100, 760, 2.00)
      ON CONFLICT (tenant_id, sku) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenant1Id, cat1Id]);
    const prd1Id = prd1.rows[0].id;

    const cust1 = await client.query(`
      INSERT INTO customers (tenant_id, code, name, contact_email, phone, address)
      VALUES ($1, 'CUST-METRO', 'Metro Living UK Ltd', 'procurement@metroliving.co.uk', '+44 20 7946 0912', '140 London Wall, London, EC2Y 5DN')
      ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `, [tenant1Id]);
    const cust1Id = cust1.rows[0].id;

    const ord1 = await client.query(`
      INSERT INTO production_orders (tenant_id, customer_id, order_number, target_dispatch_date, priority, status)
      VALUES ($1, $2, 'PO-2026-0042', NOW() + INTERVAL '14 days', 'high', 'in_production')
      ON CONFLICT (tenant_id, order_number) DO UPDATE SET status = EXCLUDED.status
      RETURNING id;
    `, [tenant1Id, cust1Id]);
    const ord1Id = ord1.rows[0].id;

    await client.query(`
      INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
      VALUES ($1, $2, $3, 10, 'BATCH-2026-088', 'in_production');
    `, [tenant1Id, ord1Id, prd1Id]);

    await client.query(`
      INSERT INTO qc_checklists (tenant_id, category_id, product_id, stage, title, items)
      VALUES ($1, $2, $3, 'inline', 'Inline First 5 QC Checklist', '[
        {"id": "c1", "name": "Grain continuity & moisture content (<12%)", "type": "checklist"},
        {"id": "m1", "name": "Table Top Length", "type": "measurement", "nominalMm": 2400, "toleranceMm": 2.0},
        {"id": "m2", "name": "Table Top Width", "type": "measurement", "nominalMm": 1100, "toleranceMm": 2.0},
        {"id": "m3", "name": "Table Height", "type": "measurement", "nominalMm": 760, "toleranceMm": 1.5}
      ]'::jsonb);
    `, [tenant1Id, cat1Id, prd1Id]);

    await client.query("COMMIT;");
    console.log("=== Neon Database Setup & Seeding Successfully Completed ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Setup failed:", err);
    throw err;
  } finally {
    client.release();
    await adminPool.end();
  }
}

main().catch(() => process.exit(1));
