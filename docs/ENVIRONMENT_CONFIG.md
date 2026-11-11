# Environment Configuration Guide — QA Management System

## Overview

The QA Management System mandates strict cryptographic secret isolation and environment configuration hygiene. In production, default or weak keys fail closed.

---

## Required Environment Variables

| Variable | Type | Description | Production Requirement |
| :--- | :--- | :--- | :--- |
| `APP_ENV` | String | Environment identifier (`production`, `staging`, `development`). | Must be `production`. |
| `NODE_ENV` | String | Node.js execution runtime mode. | Must be `production`. |
| `APP_BASE_URL` | URL | Canonical external origin (e.g. `https://qa.noblecrafts.com`). | Must be HTTPS with valid FQDN. |
| `API_BASE_URL` | URL | Canonical API base URL (e.g. `https://qa.noblecrafts.com`). | Must match application origin. |
| `DATABASE_APP_URL` | URI | PostgreSQL connection URL for application role (`qa_app_user`). | Restricted credentials (`NOBYPASSRLS`). |
| `DATABASE_ADMIN_URL`| URI | PostgreSQL connection URL for admin maintenance (`qa_admin`). | Administrative credentials used only for DDL/backup. |
| `DATABASE_POOL_MAX` | Integer | Max connections in application client pool (default `10` to `20`). | Sized per container instance. |
| `SESSION_SECRET` | Hex | 256-bit cryptographic key for session generation and validation. | ≥ 64 hex characters (32 random bytes). |
| `SESSION_SIGNING_KEY`| Hex | 256-bit secret used for HMAC-SHA256 release certificates and tokens. | ≥ 64 hex characters. No fallbacks allowed. |
| `SESSION_COOKIE_NAME`| String | Session cookie identifier (default `qa_session`). | `__Host-qa_session` in strict HTTPS. |
| `SESSION_DURATION_HOURS`| Integer | Session validity window in hours (default `12`). | 8 to 24 hours. |
| `STORAGE_DRIVER` | Enum | Storage adapter (`local` or `s3` / `gcs`). | Local persistent volume or private cloud bucket. |
| `STORAGE_LOCAL_PATH` | Path | Root directory for evidence vault (default `./storage/private`). | Outside web root (`public/`). |
| `GIT_COMMIT_SHA` | String | Full Git commit SHA for immutable traceability. | Injected during CI/CD build pipeline. |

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

The application runs pre-flight secret validation via `src/lib/security/envValidator.ts`.

If any of the following insecure defaults or conditions are encountered in production:
- Key missing or shorter than 32 characters
- Common weak passwords (`secret`, `password`, `changeme`, `12345678`)
- Legacy development fallback strings (`qa_management_production_secret_key_2026`)

The system raises a `SECURITY_VIOLATION` exception and blocks release authorization.
