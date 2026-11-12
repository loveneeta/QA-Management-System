# Environment Configuration Guide — QA Management System

## Overview

The QA Management System mandates strict cryptographic secret isolation and environment configuration hygiene. In production, default or weak keys fail closed.

---

## Required Environment Variables

### 1. Application & Core Security
| Variable | Type | Description | Production Requirement |
| :--- | :--- | :--- | :--- |
| `APP_ENV` | String | Environment identifier (`production`, `staging`, `development`). | Must be `production`. |
| `NODE_ENV` | String | Node.js execution runtime mode. | Must be `production`. |
| `APP_BASE_URL` | URL | Canonical external origin (e.g. `https://qa.noblecrafts.com`). | Must be HTTPS with valid FQDN. |
| `API_BASE_URL` | URL | Canonical API base URL (e.g. `https://qa.noblecrafts.com`). | Must match application origin. |
| `SESSION_SECRET` | Hex | 256-bit cryptographic key for session generation and validation. | ≥ 64 hex characters (32 random bytes). |
| `SESSION_SIGNING_KEY`| Hex | 256-bit secret used for HMAC-SHA256 release certificates and tokens. | ≥ 64 hex characters. No fallbacks allowed. |
| `SESSION_COOKIE_NAME`| String | Session cookie identifier (default `qa_session`). | `__Host-qa_session` in strict HTTPS. |
| `SESSION_DURATION_HOURS`| Integer | Session validity window in hours (default `12`). | 8 to 24 hours. |
| `GIT_COMMIT_SHA` | String | Full Git commit SHA for immutable traceability. | Injected during CI/CD build pipeline. |

### 2. Database Connectivity
| Variable | Type | Description | Production Requirement |
| :--- | :--- | :--- | :--- |
| `DATABASE_APP_URL` | URI | PostgreSQL connection URL for application role (`qa_app_user`). | Restricted credentials (`NOBYPASSRLS`). |
| `DATABASE_ADMIN_URL`| URI | PostgreSQL connection URL for admin maintenance (`qa_admin`). | Administrative credentials used only for DDL/backup. |
| `DATABASE_POOL_MAX` | Integer | Max connections in application client pool (default `10` to `20`). | Sized per container instance. |
| `PGPORT` / `DATABASE_PORT` | Integer | PostgreSQL port (defaults to 5432 in production, 5434 in dev). | Standard network port. |

### 3. Persistent Pluggable Storage (AWS S3 & Cloudflare R2)
| Variable | Type | Description | Production Requirement |
| :--- | :--- | :--- | :--- |
| `STORAGE_PROVIDER` | Enum | Storage provider selection: `s3`, `r2`, or `local`. | Must be `s3` or `r2` in production. `local` is strictly blocked in production. |
| `S3_BUCKET` / `AWS_S3_BUCKET` / `R2_BUCKET` | String | Private object storage bucket name for QC evidence. | Required in production. |
| `S3_ACCESS_KEY_ID` / `AWS_ACCESS_KEY_ID` / `R2_ACCESS_KEY_ID` | String | Cloud IAM access key ID with PutObject, GetObject, DeleteObject. | Required in production. Minimum privilege. |
| `S3_SECRET_ACCESS_KEY` / `AWS_SECRET_ACCESS_KEY` / `R2_SECRET_ACCESS_KEY` | String | Cloud IAM secret access key. | Required in production. High-entropy secret. |
| `S3_REGION` / `AWS_REGION` | String | S3 region (e.g. `us-east-1`, `eu-west-1`, or `auto` for Cloudflare R2). | Defaults to `us-east-1` or `auto`. |
| `S3_ENDPOINT` / `AWS_ENDPOINT_URL_S3` / `R2_ENDPOINT` | URL | Custom endpoint for Cloudflare R2 or MinIO (e.g. `https://<account-id>.r2.cloudflarestorage.com`). | Required for Cloudflare R2. Omit for standard AWS S3. |
| `S3_FORCE_PATH_STYLE` | Boolean | Force path-style addressing (`true` for R2/MinIO, `false` for AWS). | Auto-detected: `true` for R2, `false` for AWS S3. |

---

## Generation of Production Cryptographic Keys

Execute Node.js crypto generation to create non-deterministic secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Output format example:
```
a7f9b8c3d2e1f4051627384950a1b2c3d4e5f60718293a4b5c6d7e8f90123456
```

---

## Secret Validation & Insecure Fallback Prevention

The application runs pre-flight secret validation via `src/lib/security/envValidator.ts` and `src/lib/storage/index.ts`.

If any of the following insecure defaults or conditions are encountered in production:
- Key missing or shorter than 32 characters
- Common weak passwords (`secret`, `password`, `changeme`, `12345678`)
- Legacy development fallback strings (`qa_management_production_secret_key_2026`)
- Ephemeral local disk storage without configured S3/R2 object storage

The system raises a `SECURITY_VIOLATION` exception and blocks release authorization.
