# Production Release Setup — QA Management System

This is the operational checklist for deploying a real production instance. The application code does not contain real production database credentials, seeded tenants, sample orders, or default user passwords.

## Release safety

- Deploy from a reviewed release commit, not an unreviewed feature branch.
- Keep the existing production database unchanged until a verified backup and restore drill have passed.
- Never run schema setup against a business database without a reviewed change window and a restorable backup.
- Do not upload production secrets to GitHub, source files, tickets, or chat.
- Demo seeding is retired. The legacy `scripts/seed_demo.ts` command now exits without writing to the database.
- `scripts/setup_neon_schema.ts` applies the canonical schema only. It does not insert sample records or bootstrap default users.

## Required runtime configuration

Configure these values in the hosting provider's encrypted environment-variable store:

| Variable | Requirement |
| --- | --- |
| `APP_ENV` | `production` |
| `NODE_ENV` | Set by the Node.js deployment platform to `production` |
| `APP_BASE_URL` | Public HTTPS application origin |
| `API_BASE_URL` | Same public HTTPS origin |
| `DATABASE_APP_URL` | PostgreSQL URL for the restricted runtime role; no superuser or BYPASSRLS |
| `DATABASE_ADMIN_URL` | Separate PostgreSQL URL for approved maintenance/provisioning only |
| `SESSION_SECRET` | Unique cryptographically random secret, at least 32 characters |
| `SESSION_SIGNING_KEY` | Unique cryptographically random secret, at least 32 characters |
| `SESSION_COOKIE_NAME` | Use the cookie name expected by the deployed authentication configuration; enable Secure/HttpOnly/SameSite protections |
| `STORAGE_PROVIDER` | `s3` or `r2`; local disk is blocked in production |
| `S3_BUCKET` or `R2_BUCKET` | Private bucket name |
| `S3_ACCESS_KEY_ID` / `R2_ACCESS_KEY_ID` | Least-privilege object storage access key |
| `S3_SECRET_ACCESS_KEY` / `R2_SECRET_ACCESS_KEY` | Matching secret key |
| `S3_REGION` / `R2_ENDPOINT` | Provider region or R2 endpoint as applicable |
| `DATABASE_POOL_MAX` | Sized for platform instance/concurrency limits |
| `GIT_COMMIT_SHA` | Immutable deployed source commit (or platform-provided equivalent) |

Never use a database owner/admin credential as `DATABASE_APP_URL`. The runtime DB role must be a restricted application role protected by forced Row-Level Security. Keep admin connectivity unavailable to normal request handlers where possible; the current codebase still imports a dual pool, so the platform's network policy and credentials must remain least-privilege.

Generate independent secrets with a cryptographically secure random generator, for example:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Do not reuse the example output or reuse one key for both purposes.

## First tenant and administrator provisioning

There are no default production credentials. A platform owner must provision the first real tenant and privileged user through a reviewed, controlled bootstrap operation. The production bootstrap must:

1. Be executed once by an authorized operator with a separately protected admin database credential.
2. Create the actual company/tenant using verified legal/business details.
3. Create the initial user using a unique email and a one-time, randomly generated credential or secure invitation/reset flow.
4. Require MFA enrollment for privileged roles before granting production access.
5. Write an immutable audit event identifying the operator and provisioning action.
6. Never print or log passwords, reset tokens, MFA secrets, or database URLs.
7. Be removed/disabled after first use, or protected by a dedicated one-time authorization mechanism.

Do not use the retired demo identities `admin@noblecrafts.com`, `inspector@noblecrafts.com`, `manager@heritagewood.com`, or `superadmin@platform.internal`.

## Database migration controls

1. Confirm the target host/database and role before every migration.
2. Take an encrypted database backup and verify that a restore can be completed into an isolated database.
3. Run schema changes in a maintenance window using the approved admin connection.
4. Validate table count, RLS enabled + forced status, critical indexes/constraints, and tenant isolation with the application role.
5. Keep the backup and rollback plan until post-release acceptance is signed.
6. Never use the demo seed script as a migration or a production bootstrap.

The current local PostgreSQL setup script is intended only for disposable development/CI infrastructure. Do not use its built-in development role passwords for production.

## Persistent evidence storage

Production requires private S3 or Cloudflare R2 storage with server-side encryption and public access blocked. Local filesystem storage and implicit local fallback reads are disabled in production. Verify upload, authenticated retrieval, tenant isolation, checksum verification, deletion policy, and recovery before accepting real QC evidence.

## Release verification

Run in CI or a production-like staging environment using isolated test credentials and a disposable database:

```bash
npm ci
npm run lint
npx tsc --noEmit
npm test
npm run build
```

Then verify:

- `GET /api/health` returns liveness only.
- `GET /api/ready` returns ready only when PostgreSQL is reachable.
- Login, logout, password reset, MFA, role authorization, and tenant switching behave as expected.
- A user in tenant A cannot read or mutate tenant B records or evidence.
- Evidence files remain private and persistent across application restarts/deployments.
- QC approval, rework/reinspection, dispatch clearance, partial shipment, and over-dispatch constraints work with real transactional data.
- Backups and recovery are tested and documented.
- Logs, monitoring, alerting, retention, and incident response are configured.

## Known release gate

This repository hardening does not provision external infrastructure or configure hosting-provider environment variables. Production launch remains blocked until the database, private object storage, secure first-administrator provisioning, backup/restore, and full CI regression checks are completed against the intended production environment.
