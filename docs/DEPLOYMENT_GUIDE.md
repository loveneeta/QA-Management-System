> Out of date. Follow GO_ONLINE.md instead.

# Deployment Guide — QA Management System

Last updated: 2026-12-21

> **Warning:** Do **not** deploy the current checkpoint to production. See `docs/PRODUCTION_READINESS_REPORT.md` for open blockers.

## Prerequisites
- **Node.js:** `v20+` LTS recommended (locally verified on `v26.5.0`, npm `11.17.0`).
- **Database:** PostgreSQL 18 (local) or Neon Serverless PostgreSQL with TLS (`sslmode=require`).
- **Object Storage:** Private S3 or Cloudflare R2 bucket for production (local disk storage is only suitable for dev/test).

## Required Environment Variables (Never Commit Secrets)
```bash
APP_ENV=production
APP_BASE_URL=https://your-domain
API_BASE_URL=https://your-domain

# Separate least-privilege database roles (TLS required in production)
DATABASE_ADMIN_URL=postgresql://<admin_role>:<password>@<host>/<db>?sslmode=require
DATABASE_APP_URL=postgresql://<app_role_nobypassrls>:<password>@<host>/<db>?sslmode=require
DATABASE_POOL_MAX=10

# Cryptographic secrets (min 32 random bytes each; rotate if ever exposed)
SESSION_SECRET=<random-64-hex>
SESSION_SIGNING_KEY=<random-64-hex>
SESSION_COOKIE_NAME=qa_session
SESSION_DURATION_HOURS=12

# Storage (S3/R2 recommended for serverless/production)
STORAGE_PROVIDER=s3   # or r2 | local
S3_BUCKET=<private-bucket-name>
S3_ACCESS_KEY_ID=<key>
S3_SECRET_ACCESS_KEY=<secret>
S3_ENDPOINT=<endpoint>
S3_REGION=<region>

# Optional: Neon Realtime (remove fallback secret before production)
NEON_REALTIME_URL=
NEON_REALTIME_SECRET=

# Future M22 WhatsApp Business API (not yet implemented)
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_WEBHOOK_VERIFY_TOKEN=
WHATSAPP_APP_SECRET=
```

## Local Development Setup
```bash
npm ci
# Start PostgreSQL 18 locally (Homebrew example on macOS):
pg_ctl -D /usr/local/var/postgresql@18 -l /usr/local/var/log/postgresql@18.log start
# Initialize database schema, roles (qa_admin / qa_app_user), and forced RLS:
PGPORT=5432 PG_SUPERUSER=$(whoami) npm run db:setup
# Seed demo and senior staging datasets:
PGPORT=5432 npx tsx scripts/seed_demo.ts
PGPORT=5432 npx tsx scripts/seed_senior_staging.ts
# Optional (needed for M15 test suite):
PGPORT=5432 npx tsx scripts/provision_senior_qa.ts
# Run quality migration (idempotent, already included in canonical_schema.ts):
# DATABASE_ADMIN_URL=... npm run db:migrate:quality
```

## Verification & Launch Commands
```bash
npx tsc --noEmit
npm run lint
npm run build
npm run start
# In another terminal (with PGPORT set to your DB port):
npm test
```

## Rollback & Safety Rules
1. Always take a database backup before running migrations in staging or production.
2. Never run `scripts/setup_db.ts` or destructive SQL against production.
3. Verify `qa_app_user` has `NOSUPERUSER` and `NOBYPASSRLS` and owns no protected tables.
4. Confirm `GET /api/health` and `GET /api/ready` return `200 OK` after deployment.
