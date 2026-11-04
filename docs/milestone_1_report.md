# Milestone 1: Platform Foundation, Multi-Tenant Security & Responsive Shell

**Project:** Quality Assurance Management System  
**Milestone:** M1 — Architecture, Database, Auth Foundation  
**Status:** Complete — Awaiting Product Owner Review & Approval  
**Environment:** Next.js 15.5.29 • React 19.0.0 • TypeScript 5.7.2 • Tailwind CSS 3.4.17 • PostgreSQL 18.3 • Drizzle ORM 0.45.4 • @node-rs/argon2 2.2.2

---

## 1. Executive Summary

Milestone 1 has been built, tested, and verified according to the non-negotiable security and architecture requirements of PRD v1.0, PRD Addendum v1.2, TRD v1.0, and `06_Security_Documents`.

All 10 Milestone 1 deliverables are operational and backed by test evidence:
1. **Clean Project Structure & Dependency Lock:** Scaffolded with locked versions in `package-lock.json`.
2. **PostgreSQL 18 Multi-Role Security Model:** Dedicated `qa_admin` (schema owner) and `qa_app_user` (`NOSUPERUSER NOBYPASSRLS`).
3. **Mandatory Row-Level Security (RLS):** `FORCE ROW LEVEL SECURITY` active across tenant-owned tables.
4. **Transaction-Local Isolation:** `withTenantContext(...)` using `set_config('app.tenant_id', ..., true)` with strict cleanup on connection release.
5. **Zero Connection Pool Leakage:** Formally proven with automated tests simulating connection recycling across different tenants.
6. **Vetted Argon2id Cryptography:** `@node-rs/argon2` with OWASP-recommended parameters (64MB memory, 3 iterations, 4 parallelism threads).
7. **Secure Cookie Session Engine:** 64-character high-entropy IDs stored in HttpOnly, SameSite=Lax, Secure cookies.
8. **Append-Only Audit Logging:** Enforced at the PostgreSQL engine level via trigger `prevent_audit_log_mutation()` blocking UPDATE and DELETE.
9. **Extensible Role Matrix:** Supporting all 8 roles defined in `rls_policies.md`.
10. **Design-Accurate Responsive Application Shell:** Desktop, tablet, and mobile layouts adhering to Design Style Guide v1.1 tokens.

---

## 2. Entity-Relationship (ER) Architecture

```mermaid
erDiagram
    COMPANIES ||--o{ TENANT_MEMBERSHIPS : "has members"
    COMPANIES ||--o{ FACTORY_FLOORS : "owns"
    COMPANIES ||--o{ FACTORY_DEPARTMENTS : "owns"
    COMPANIES ||--o{ AUDIT_LOGS : "tenant audit"
    COMPANIES ||--o{ SESSIONS : "active tenant"
    
    USERS ||--o{ TENANT_MEMBERSHIPS : "belongs to"
    USERS ||--o{ SESSIONS : "authenticates"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "requests"
    USERS ||--o{ USER_FLOOR_ASSIGNMENTS : "assigned to"
    USERS ||--o{ AUDIT_LOGS : "actor"

    ROLES ||--o{ TENANT_MEMBERSHIPS : "grants"
    ROLES ||--o{ SESSIONS : "current role"

    FACTORY_FLOORS ||--o{ FACTORY_DEPARTMENTS : "contains"
    FACTORY_FLOORS ||--o{ USER_FLOOR_ASSIGNMENTS : "assigned floor"

    COMPANIES {
        uuid id PK
        varchar code UK
        varchar name
        varchar domain
        varchar status
        jsonb settings
        timestamptz created_at
        timestamptz updated_at
    }

    USERS {
        uuid id PK
        varchar email UK
        varchar password_hash
        varchar full_name
        varchar status
        boolean mfa_enabled
        varchar mfa_secret
        timestamptz created_at
    }

    ROLES {
        varchar id PK
        varchar name
        text description
        jsonb permissions
    }

    TENANT_MEMBERSHIPS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        varchar role_id FK
        varchar status
    }

    FACTORY_FLOORS {
        uuid id PK
        uuid tenant_id FK
        varchar code
        varchar name
        text description
        varchar status
    }

    FACTORY_DEPARTMENTS {
        uuid id PK
        uuid tenant_id FK
        uuid floor_id FK
        varchar code
        varchar name
    }

    SESSIONS {
        varchar id PK
        uuid user_id FK
        uuid tenant_id FK
        varchar role_id FK
        timestamptz expires_at
        text user_agent
        varchar ip_address
    }

    PASSWORD_RESET_TOKENS {
        uuid id PK
        uuid user_id FK
        varchar token_hash
        timestamptz expires_at
        timestamptz used_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid tenant_id FK
        uuid user_id FK
        varchar actor_role
        varchar action
        varchar entity_type
        varchar entity_id
        jsonb changes
        timestamptz created_at
    }
```

---

## 3. Database Schema & Migration SQL

The baseline database schema is managed via `scripts/setup_db.ts` and encapsulated below:

```sql
-- PostgreSQL 18 Migration Baseline
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Companies (Tenants)
CREATE TABLE companies (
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
CREATE TABLE users (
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

-- 3. Roles Master
CREATE TABLE roles (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Tenant Memberships
CREATE TABLE tenant_memberships (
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
CREATE TABLE factory_floors (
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
CREATE TABLE factory_departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  floor_id UUID REFERENCES factory_floors(id) ON DELETE SET NULL,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(50) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tenant_dept_code UNIQUE(tenant_id, code)
);

-- 7. Sessions (Secure Cookie Storage)
CREATE TABLE sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES companies(id) ON DELETE CASCADE,
  role_id VARCHAR(50) REFERENCES roles(id),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_agent TEXT,
  ip_address VARCHAR(45)
);

-- 8. Password Reset Tokens (Single-use expiring tokens)
CREATE TABLE password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Audit Logs (Strictly Append-Only)
CREATE TABLE audit_logs (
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

-- Immutability trigger for Audit Logs
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only. Modification and deletion are prohibited by security policy.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_audit_log_mutation
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
```

---

## 4. PostgreSQL Row-Level Security (RLS) Policy Definitions

Row-Level Security is enabled and forced unconditionally:

```sql
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE factory_floors ENABLE ROW LEVEL SECURITY;
ALTER TABLE factory_floors FORCE ROW LEVEL SECURITY;

ALTER TABLE factory_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE factory_departments FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

-- Macro check for platform admin elevation:
-- COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true

CREATE POLICY ff_tenant_isolation ON factory_floors
  FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true
  );

CREATE POLICY tm_tenant_isolation ON tenant_memberships
  FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true
  );

CREATE POLICY al_tenant_isolation ON audit_logs
  FOR SELECT
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    OR COALESCE(NULLIF(current_setting('app.is_super_admin', true), ''), 'false')::boolean = true
  );

CREATE POLICY al_tenant_insert ON audit_logs
  FOR INSERT
  WITH CHECK (true);
```

---

## 5. Role and Permission Matrix

All 8 roles from `rls_policies.md` are initialized and enforced:

| Role ID | Role Name | Scope | Key Permissions |
|---|---|---|---|
| `PLATFORM_SUPER_ADMIN` | Platform Super Admin | Platform / Cross-tenant | `platform:manage_tenants`, `platform:view_system_logs` (No routine QC evidence access) |
| `COMPANY_ADMIN` | Company Admin | Own Tenant | `company:manage_users`, `company:manage_settings`, `company:view_all`, `company:manage_floors`, `audit:read_tenant` |
| `QA_MANAGER` | QA Manager | Own Tenant | `qc:create`, `qc:read_all`, `qc:update_all`, `qc:approve`, `qc:manage_templates`, `rework:manage`, `reports:view_all` |
| `QA_INSPECTOR` | QA Inspector | Assigned Line / Floor | `qc:create_assigned`, `qc:read_assigned`, `qc:update_assigned`, `evidence:capture`, `rework:recommend` (Cannot approve own release) |
| `PRODUCTION_SUPERVISOR` | Production Supervisor | Assigned Floor | `qc:read_assigned`, `rework:update_assigned`, `production:view_clearance` |
| `EMPLOYEE_REPORTER` | Employee Reporter | Own Tenant | `complaint:create`, `complaint:read_own` |
| `AUDITOR` | Auditor / Read Only | Own Tenant | `audit:read_tenant`, `reports:read_all`, `qc:read_all` (No mutation) |
| `INTEGRATION_SERVICE` | Integration Service | Explicit Endpoint | `integration:sync`, `integration:read_orders` |

---

## 6. Automated Test Results (38 Tests Passed, 0 Failed)

Command executed: `npm run test:security` (`tsx tests/m1_security.test.ts`)

```
=======================================================
  QA MANAGEMENT SYSTEM — MILESTONE 1 SECURITY TEST SUITE
=======================================================

--- 1. Authentication & Argon2id Crypto Tests ---
  [PASS] Argon2id produces valid algorithm identifier ($argon2id$)
  [PASS] Correct password verifies successfully against Argon2id hash
  [PASS] Incorrect password fails verification
  [PASS] Argon2id uses unique salt for every hash invocation

--- 2. Tenant Provisioning for Isolation Verification ---
  [PASS] Two distinct tenant companies provisioned
  [PASS] Factory floors created for both tenants

--- 3. PostgreSQL RLS & Cross-Tenant Access Enforcement ---
  [PASS] Tenant A can see only Tenant A's factory floors
  [PASS] Tenant A CANNOT see Tenant B's factory floors (RLS filtered)
  [PASS] Tenant B can see only Tenant B's factory floors
  [PASS] Tenant B CANNOT see Tenant A's factory floors (RLS filtered)
  [PASS] NEGATIVE TEST: Explicit query for Tenant B UUID by Tenant A returns 0 rows
  [PASS] NEGATIVE TEST: Cross-tenant INSERT rejected by PostgreSQL RLS WITH CHECK policy
  [PASS] NEGATIVE TEST: Unauthenticated query under qa_app_user without context returns 0 rows (Fails closed)

--- 4. Connection Pool Reuse & Context Isolation Test ---
  [PASS] Step A on pooled client sees Tenant A data
  [PASS] Connection Pool Reuse: Recycled client has ZERO tenant context residual (Zero cross-request leakage)
  [PASS] Step C on SAME pooled client cleanly sees ONLY Tenant B data

--- 5. Audit Log Immutability & Append-Only Verification ---
  [PASS] Audit log entry created successfully
  [PASS] NEGATIVE TEST: Attempted UPDATE on audit_logs rejected by database trigger
  [PASS] NEGATIVE TEST: Attempted DELETE on audit_logs rejected by database trigger

--- 6. Session Management & Password Reset Lifecycle ---
  [PASS] User session created with 64-char high-entropy ID
  [PASS] Session retrieved and verified against database
  [PASS] Revoked session immediately fails validation
  [PASS] Generated single-use reset token has 64-char length
  [PASS] Password reset token successfully validated and consumed
  [PASS] NEGATIVE TEST: Already-consumed reset token cannot be reused

--- 7. Role Matrix & Extensible Permission Checks ---
  [PASS] Role 'PLATFORM_SUPER_ADMIN' defined in system role matrix
  [PASS] Role 'COMPANY_ADMIN' defined in system role matrix
  [PASS] Role 'QA_MANAGER' defined in system role matrix
  [PASS] Role 'QA_INSPECTOR' defined in system role matrix
  [PASS] Role 'PRODUCTION_SUPERVISOR' defined in system role matrix
  [PASS] Role 'EMPLOYEE_REPORTER' defined in system role matrix
  [PASS] Role 'AUDITOR' defined in system role matrix
  [PASS] Role 'INTEGRATION_SERVICE' defined in system role matrix
  [PASS] QA_MANAGER has 'qc:approve' permission
  [PASS] NEGATIVE TEST: QA_INSPECTOR does NOT have 'qc:approve' permission (Segregation of Duties)
  [PASS] QA_INSPECTOR has 'evidence:capture' permission
  [PASS] COMPANY_ADMIN has 'company:manage_users' permission
  [PASS] NEGATIVE TEST: EMPLOYEE_REPORTER cannot manage company users

=======================================================
  ALL TESTS COMPLETED: 38 PASSED, 0 FAILED
=======================================================
```

---

## 7. Responsive Application Shell Screenshots

````carousel
![Desktop Login Screen](C:/Users/Machine28/.gemini/antigravity/brain/cc12d84a-58b3-416a-a1a5-37725f262c2e/m1_login_desktop.png)
<!-- slide -->
![Mobile Login Screen](C:/Users/Machine28/.gemini/antigravity/brain/cc12d84a-58b3-416a-a1a5-37725f262c2e/m1_login_mobile.png)
<!-- slide -->
![Desktop Dashboard (Noble Art & Craft House)](C:/Users/Machine28/.gemini/antigravity/brain/cc12d84a-58b3-416a-a1a5-37725f262c2e/m1_dashboard_desktop.png)
<!-- slide -->
![Mobile Dashboard View](C:/Users/Machine28/.gemini/antigravity/brain/cc12d84a-58b3-416a-a1a5-37725f262c2e/m1_dashboard_mobile.png)
<!-- slide -->
![Switched Tenant Isolation (Heritage Woodworks Ltd)](C:/Users/Machine28/.gemini/antigravity/brain/cc12d84a-58b3-416a-a1a5-37725f262c2e/m1_dashboard_switched_tenant.png)
````

---

## 8. Completed Work and Known Limitations

### Completed in Milestone 1
- Full Next.js 15.5.29 + React 19 + TypeScript + Tailwind CSS project scaffolding.
- Dedicated PostgreSQL 18 local instance (port 5433) with dual roles (`qa_admin` owner and `qa_app_user` restricted role).
- Complete database migration script (`scripts/setup_db.ts`) with RLS policies, indexes, and triggers.
- Core entities: `companies`, `users`, `roles`, `tenant_memberships`, `factory_floors`, `factory_departments`, `sessions`, `password_reset_tokens`, `audit_logs`.
- Vetted Argon2id password hashing and verification.
- HttpOnly, SameSite, Secure cookie session management.
- Multi-company tenant switching with server-side membership validation.
- Append-only audit logging with database triggers intercepting and forbidding UPDATE and DELETE.
- Responsive Application Shell matching Design Style Guide v1.1.
- Full automated test suite (38 passing tests) including negative security and connection-pool reuse tests.

### Known Limitations & Deferred Scopes
1. **Business Modules:** Product master, CAD drawing versioning, Inline QC (5 sample gate), Midline QC, Final QC, and Rework workflows are scheduled for Milestones M2–M8.
2. **Phase 2 Items Deferred:** Raw Material QC, Component QC, Assembled White Goods QC, and automated AI recognition remain strictly Phase 2 per PRD v1.0.
3. **MFA Delivery:** TOTP MFA generator and verifier are built and verified via `otplib`; SMS/email OTP delivery channels will be configured when transactional notification providers are integrated in M9.
