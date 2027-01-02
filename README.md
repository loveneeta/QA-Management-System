# QA Management System

Multi-company quality assurance and manufacturing execution workflows for furniture and handicraft manufacturing.

## Stack

- Next.js 15 / React 19 / TypeScript
- PostgreSQL with forced Row-Level Security (RLS)
- Drizzle ORM and PostgreSQL connection pooling
- Argon2id password hashing, HTTP-only sessions, TOTP MFA
- Private evidence storage via S3-compatible storage (AWS S3 / Cloudflare R2)

## Production posture

This repository is configured to avoid embedding production database credentials or creating default demo users. Production runtime configuration must be supplied by the deployment environment. Production evidence storage requires an explicitly configured private S3/R2 provider. The demo seeder is retired and does not write data.

**The application is not production-ready solely because it builds.** External infrastructure, secure first-administrator provisioning, backup/restore, monitoring, and regression verification must be completed in the target environment before real business data is entered.

## Development

1. Install the locked dependencies:

   ```bash
   npm ci
   ```

2. Configure `.env.local` with a dedicated development PostgreSQL instance, test-only secrets, and local storage.

3. Start the app:

   ```bash
   npm run dev
   ```

4. Run checks:

   ```bash
   npm run lint
   npx tsc --noEmit
   npm test
   npm run build
   ```

Use disposable test databases for automated suites. Do not point tests or local seeders at production.

## Production deployment

Read [Production Release Setup](docs/PRODUCTION_RELEASE_SETUP.md) and [Going online](docs/GO_ONLINE.md) before deploying. They cover required environment variables, database role requirements, first tenant/admin provisioning, storage configuration, migration safety, and release verification.

Additional operational documents:

- [Production Deployment](docs/PRODUCTION_DEPLOYMENT.md)
- [Environment Configuration](docs/ENVIRONMENT_CONFIG.md)
- [Disaster Recovery](docs/DISASTER_RECOVERY.md)
- [Incident Response](docs/INCIDENT_RESPONSE.md)
- [Release Acceptance & Production Verification Report](docs/RELEASE_ACCEPTANCE_REPORT.md)

## Security reporting

Do not publish credentials, customer information, production records, or evidence files in issues. Report suspected vulnerabilities privately to repository maintainers.
