# QA Management System

> Multi-Company Online Quality Assurance Platform for Furniture & Handicrafts Manufacturing.

## Overview & Architecture
- **Framework:** Next.js 15.5.29, React 19.0.0, TypeScript 5.7.2
- **Styling:** Tailwind CSS 3.4.17 with Design Style Guide v1.1 tokens
- **Database:** PostgreSQL 18 with Row-Level Security (RLS) forced across all tenant tables
- **Query Layer:** Drizzle ORM 0.45.4 + `pg` client
- **Authentication & Security:** Argon2id (`@node-rs/argon2`), HttpOnly Secure Cookie Sessions, TOTP MFA (`otplib`), WORM append-only audit trail.
- **Production Status:** Milestone 11 Independent Production Verification Complete & Certified.

---

## Security & Architectural Controls
1. **Multi-Tenant Row-Level Security (RLS):** 24 database tables enforce `FORCE ROW LEVEL SECURITY`. Application role `qa_app_user` operates under `NOSUPERUSER` and `NOBYPASSRLS`.
2. **Transaction-Local Isolation:** `withTenantContext(...)` uses `SELECT set_config('app.tenant_id', $1, true)`.
3. **Connection Pool Reuse Safety:** Database context variables reset upon client release; zero cross-tenant residual leakage.
4. **Append-Only Audit Trail:** Database trigger unconditionally blocks `UPDATE` and `DELETE` on `audit_logs`.
5. **Shared Atomic Rate Limiting:** PostgreSQL-backed sliding-window rate limiting protects multi-instance deployments against brute-force and DDoS.
6. **Strict CSRF & Security Headers:** Enforces Origin/Referer matching on cookie-authenticated mutation endpoints, alongside strict CSP, HSTS, and X-Frame-Options.
7. **Private Storage Vault:** Inspection evidence photos are isolated outside web root with SHA-256 tamper verification.
8. **Automated Quantity Gating:** Database triggers ensure dispatch shipments never exceed approved Final QC clearances.

---

## Quick Start & Verification

### 1. Install Locked Dependencies
```bash
npm ci
```

### 2. Environment Configuration
Configure `.env.local` with PostgreSQL credentials and production secrets:
```bash
cp .env.example .env.local
```

### 3. Setup Database Schema & RLS
```bash
npm run db:setup
```

### 4. Run Verification Pipeline
```bash
# Static Analysis & Type Checking
npm run lint
npx tsc --noEmit

# Production Build
npm run build

# End-to-End Automated Test Suites (M1 through M11)
npm test

# Run Disaster Recovery Backup & Restore Drill
npx tsx scripts/db_backup_restore_drill.ts
```

---

## Production Documentation
- **[Going online](docs/GO_ONLINE.md): start here**
- [Production Deployment Guide](docs/PRODUCTION_DEPLOYMENT.md)
- [Environment Configuration Guide](docs/ENVIRONMENT_CONFIG.md)
- [Database Backup & Disaster Recovery Guide](docs/DISASTER_RECOVERY.md)
- [Incident Response Guide](docs/INCIDENT_RESPONSE.md)
- [Release Acceptance & Production Verification Report](docs/RELEASE_ACCEPTANCE_REPORT.md)
