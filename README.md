# QA Management System

> Multi-Company Online Quality Assurance Platform for Furniture & Handicrafts Manufacturing.

## Architecture Baseline (Milestone 1 Complete)
- **Framework:** Next.js 15.5.29, React 19.0.0, TypeScript 5.7.2
- **Styling:** Tailwind CSS 3.4.17 with Design Style Guide v1.1 tokens
- **Database:** PostgreSQL 18 with Row-Level Security (RLS) forced across all tenant tables
- **Query Layer:** Drizzle ORM 0.45.4 + `pg` client
- **Authentication & Security:** Vetted Argon2id (`@node-rs/argon2`), HttpOnly Secure Cookie Sessions, TOTP MFA (`otplib`), and append-only database audit logs.

## Security Controls Implemented & Verified
1. **Multi-Tenant Row-Level Security (RLS):** All tenant tables enforce `FORCE ROW LEVEL SECURITY`. Application role `qa_app_user` has `NOSUPERUSER` and `NOBYPASSRLS`.
2. **Transaction-Local Isolation:** `withTenantContext(...)` uses `SELECT set_config('app.tenant_id', $1, true)`.
3. **Connection Pool Reuse Safety:** Database context variables reset upon client release; tested against cross-tenant residual leakage.
4. **Append-Only Audit Trail:** Database trigger unconditionally blocks `UPDATE` and `DELETE` on `audit_logs`.
5. **Argon2id Passwords:** OWASP-compliant parameters (64MB memory, 3 iterations, 4 parallelism threads).
6. **Role-Based Access Control:** 8 discrete roles supported with negative segregation-of-duties checks.

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Configuration
Copy `.env.example` to `.env.local` and configure your PostgreSQL 18 credentials:
```bash
cp .env.example .env.local
```

### 3. Setup Database Schema & RLS
```bash
npm run db:setup
```

### 4. Seed Demo Tenant Data
```bash
npx tsx scripts/seed_demo.ts
```

### 5. Run Security Test Suite (38 Tests)
```bash
npm run test:security
```

### 6. Start Development Server
```bash
npm run dev
```
Navigate to `http://localhost:3000`.

### Demo Test Credentials:
- **Noble Crafts Admin (Tenant A):** `admin@noblecrafts.com` / `Password123!`
- **Noble Crafts Inspector (Tenant A):** `inspector@noblecrafts.com` / `Password123!`
- **Heritage Woodworks Manager (Tenant B):** `manager@heritagewood.com` / `Password123!`
- **Platform Super Admin:** `superadmin@platform.internal` / `SuperAdmin2026!`

## Documentation
See `docs/` for original PRD, TRD, Design Style Guide, Security Pack, and `docs/milestone_1_report.md` for full Milestone 1 verification details.
