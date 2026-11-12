import pg from "pg";

const { Client } = pg;

async function main() {
  console.log("=== Setting up PostgreSQL 18 for QA Management System ===");

  const host = process.env.PGHOST || "127.0.0.1";
  const port = parseInt(process.env.PGPORT || process.env.DATABASE_PORT || "5434", 10);
  const superuser = process.env.PG_SUPERUSER || "postgres";
  const superuserPassword = process.env.PG_SUPERUSER_PASSWORD || "";

  // 1. Connect as superuser to 'postgres'
  const superuserClient = new Client({
    host,
    port,
    user: superuser,
    ...(superuserPassword ? { password: superuserPassword } : {}),
    database: "postgres",
  });
  await superuserClient.connect();

  const dbCheck = await superuserClient.query(
    "SELECT 1 FROM pg_database WHERE datname = 'qa_management'"
  );
  if (dbCheck.rows.length === 0) {
    console.log("Creating database 'qa_management'...");
    await superuserClient.query("CREATE DATABASE qa_management WITH ENCODING 'UTF8'");
  } else {
    console.log("Database 'qa_management' already exists.");
  }

  console.log("Configuring database roles...");
  await superuserClient.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qa_admin') THEN
        CREATE ROLE qa_admin WITH LOGIN PASSWORD 'qa_admin_local_pw_2026' CREATEDB;
      ELSE
        ALTER ROLE qa_admin WITH LOGIN PASSWORD 'qa_admin_local_pw_2026';
      END IF;

      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qa_app_user') THEN
        CREATE ROLE qa_app_user WITH LOGIN PASSWORD 'qa_app_local_pw_2026' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      ELSE
        ALTER ROLE qa_app_user WITH LOGIN PASSWORD 'qa_app_local_pw_2026' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      END IF;
    END
    $$;
  `);

  await superuserClient.query(`ALTER DATABASE qa_management OWNER TO qa_admin;`);
  await superuserClient.end();

  // 2. Connect as superuser to 'qa_management' to create extensions and grant privileges
  const superuserDbClient = new Client({
    host,
    port,
    user: superuser,
    ...(superuserPassword ? { password: superuserPassword } : {}),
    database: "qa_management",
  });
  await superuserDbClient.connect();
  await superuserDbClient.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);
  await superuserDbClient.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);
  await superuserDbClient.query(`GRANT ALL ON SCHEMA public TO qa_admin;`);
  await superuserDbClient.end();

  // 3. Connect to qa_management as qa_admin to create schema and tables
  console.log("Connecting to 'qa_management' as qa_admin...");
  const adminClient = new Client({
    host,
    port,
    user: "qa_admin",
    password: "qa_admin_local_pw_2026",
    database: "qa_management",
  });
  await adminClient.connect();

  console.log("Applying core schema and tables...");

  await adminClient.query(`
    -- 1. Companies (Tenants)
    CREATE TABLE IF NOT EXISTS companies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      code VARCHAR(30) UNIQUE NOT NULL,
      name VARCHAR(255) NOT NULL,
      domain VARCHAR(255),
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
      settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 2. Users Master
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

    -- 3. Roles Master (Supports all roles defined in rls_policies.md)
    CREATE TABLE IF NOT EXISTS roles (
      id VARCHAR(50) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 4. Tenant Memberships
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

    -- 5. Factory Floors (Tenant-scoped)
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

    -- 6. Factory Departments (Tenant-scoped)
    CREATE TABLE IF NOT EXISTS factory_departments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
      floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
      name VARCHAR(100) NOT NULL,
      code VARCHAR(50) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_tenant_dept_code UNIQUE(tenant_id, code)
    );

    -- 7. User Floor Assignments (Tenant-scoped)
    CREATE TABLE IF NOT EXISTS user_floor_assignments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      floor_id UUID NOT NULL REFERENCES factory_floors(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_tenant_user_floor UNIQUE(tenant_id, user_id, floor_id)
    );

    -- 8. User Sessions (Secure HttpOnly Cookie Store)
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

    -- 9. Password Reset Tokens (Single-use expiring tokens)
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(64) NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- 10. Audit Logs (Strictly Append-Only)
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
  `);

  console.log("Enforcing immutability on audit_logs...");
  await adminClient.query(`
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
  `);

  console.log("Applying PostgreSQL Row-Level Security (RLS) policies...");

  const tenantTables = [
    "tenant_memberships",
    "factory_floors",
    "factory_departments",
    "user_floor_assignments",
    "audit_logs"
  ];

  for (const table of tenantTables) {
    await adminClient.query(`
      ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
    `);
  }

  const superAdminCheck = `COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true`;

  // 1. tenant_memberships
  await adminClient.query(`
    DROP POLICY IF EXISTS tm_tenant_isolation ON tenant_memberships;
    CREATE POLICY tm_tenant_isolation ON tenant_memberships
      FOR ALL
      USING (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      )
      WITH CHECK (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      );
  `);

  // 2. factory_floors
  await adminClient.query(`
    DROP POLICY IF EXISTS ff_tenant_isolation ON factory_floors;
    CREATE POLICY ff_tenant_isolation ON factory_floors
      FOR ALL
      USING (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      )
      WITH CHECK (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      );
  `);

  // 3. factory_departments
  await adminClient.query(`
    DROP POLICY IF EXISTS fd_tenant_isolation ON factory_departments;
    CREATE POLICY fd_tenant_isolation ON factory_departments
      FOR ALL
      USING (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      )
      WITH CHECK (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      );
  `);

  // 4. user_floor_assignments
  await adminClient.query(`
    DROP POLICY IF EXISTS ufa_tenant_isolation ON user_floor_assignments;
    CREATE POLICY ufa_tenant_isolation ON user_floor_assignments
      FOR ALL
      USING (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      )
      WITH CHECK (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      );
  `);

  // 5. audit_logs: SELECT isolated by tenant. INSERT append-only. UPDATE/DELETE routed to trigger.
  await adminClient.query(`
    DROP POLICY IF EXISTS al_tenant_isolation ON audit_logs;
    CREATE POLICY al_tenant_isolation ON audit_logs
      FOR SELECT
      USING (
        tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
        OR ${superAdminCheck}
      );

    DROP POLICY IF EXISTS al_tenant_insert ON audit_logs;
    CREATE POLICY al_tenant_insert ON audit_logs
      FOR INSERT
      WITH CHECK (true);

    DROP POLICY IF EXISTS al_tenant_update ON audit_logs;
    CREATE POLICY al_tenant_update ON audit_logs
      FOR UPDATE
      USING (true)
      WITH CHECK (true);

    DROP POLICY IF EXISTS al_tenant_delete ON audit_logs;
    CREATE POLICY al_tenant_delete ON audit_logs
      FOR DELETE
      USING (true);
  `);

  console.log("Granting least-privilege permissions to qa_app_user (subject to RLS)...");
  await adminClient.query(`
    GRANT USAGE ON SCHEMA public TO qa_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qa_app_user;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qa_app_user;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qa_app_user;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO qa_app_user;
  `);

  console.log("Seeding baseline roles from rls_policies.md...");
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
    await adminClient.query(`
      INSERT INTO roles (id, name, description, permissions)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        permissions = EXCLUDED.permissions;
    `, [r.id, r.name, r.description, JSON.stringify(r.permissions)]);
  }

  await adminClient.end();
  console.log("=== PostgreSQL Database & Security Setup Complete ===");
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
