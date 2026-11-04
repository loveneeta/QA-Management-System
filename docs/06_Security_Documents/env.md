# Environment Variables & Secret Management

A secret committed to source control is considered compromised even if later deleted.

## Rules
- Production secrets belong in the hosting platform's secret manager or an approved vault.
- Local secrets belong in ignored `.env.local` or an equivalent protected local store.
- Commit only `.env.example` with placeholders.
- Never expose backend secrets through frontend public variables, mobile bundles, source maps, logs, or diagnostic exports.
- Separate development, staging, and production credentials.
- Restrict secret access by environment and service identity. Rotate on exposure or suspected compromise.

## Illustrative inventory
| Variable | Secret? | Location | Purpose |
|---|---:|---|---|
| `APP_ENV` | No | Server config | Environment |
| `APP_BASE_URL` | No | Server config | Canonical app URL |
| `API_BASE_URL` | Public if intended | Client/server config | API origin |
| `DATABASE_URL` | Yes | Backend secret manager | PostgreSQL |
| `DATABASE_POOL_MAX` | No | Server config | Pool limit |
| `AUTH_ISSUER_URL` | Usually no | Server config | OIDC issuer |
| `AUTH_CLIENT_ID` | Usually no | Provider-dependent | OAuth client ID |
| `AUTH_CLIENT_SECRET` | Yes | Backend secret manager | OAuth secret |
| `SESSION_SIGNING_KEY` | Yes | Backend secret manager | Session signing |
| `TOKEN_ENCRYPTION_KEY` | Yes | Backend secret manager | Token encryption |
| `SMTP_HOST` / `SMTP_PORT` | No | Server config | Email |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | Depends / Yes | Secret manager if credential | Email auth |
| `OBJECT_STORAGE_ENDPOINT` | No | Server config | Storage endpoint |
| `OBJECT_STORAGE_BUCKET` | No | Server config | Private evidence bucket |
| `OBJECT_STORAGE_ACCESS_KEY` / `OBJECT_STORAGE_SECRET_KEY` | Yes | Backend secret manager | Storage auth |
| `REDIS_URL` / `REDIS_PASSWORD` | Yes if authenticated | Backend secret manager | Optional cache/queue |
| `WHATSAPP_API_BASE_URL` | No | Server config | Optional integration |
| `WHATSAPP_ACCESS_TOKEN` | Yes | Backend secret manager | Optional API token |
| `WHATSAPP_VERIFY_TOKEN` / `WHATSAPP_APP_SECRET` | Yes | Backend secret manager | Webhook verification |
| `SENTRY_DSN` | Treat as sensitive config | Restricted provider config | Error monitoring |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | No | Server config | Telemetry |
| `OTEL_EXPORTER_OTLP_HEADERS` | Yes if credentials included | Backend secret manager | Telemetry auth |
| `CORS_ALLOWED_ORIGINS` | No | Server config | Trusted origins |

These names are examples. Map them to the selected framework/providers and remove unused entries.

## Safe `.env.example`
```dotenv
APP_ENV=development
APP_BASE_URL=http://localhost:3000
API_BASE_URL=http://localhost:8000
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DB_NAME
DATABASE_POOL_MAX=10
AUTH_ISSUER_URL=
AUTH_CLIENT_ID=
OBJECT_STORAGE_ENDPOINT=
OBJECT_STORAGE_BUCKET=qa-evidence-private
OBJECT_STORAGE_REGION=
REDIS_URL=
CORS_ALLOWED_ORIGINS=http://localhost:3000
```
This contains placeholders only. Supply secrets separately; never commit real values.

## Frontend/backend boundary
Public values may include a deliberately public app/API URL or OAuth public client ID. Backend-only values include database credentials, signing/encryption keys, OAuth client secrets, object-storage credentials, email credentials, WhatsApp tokens, webhook secrets, and privileged API keys. Never put secrets in variables with public prefixes such as `VITE_` or `NEXT_PUBLIC_`.

## Rotation and repository hygiene
1. Revoke/rotate the credential at its source.
2. Update secret manager and redeploy safely.
3. Revoke sessions/tokens if auth material may be affected.
4. Review logs and audit events.
5. Remove leaked values from Git history where feasible; history rewriting does not replace rotation.
6. Add `.env`, `.env.*`, key files, and service-account files to `.gitignore`; keep `.env.example`.
7. Enable secret scanning in CI and mask CI logs.

## Environment separation
Development uses synthetic data and restricted credentials. Staging uses separate credentials and test data. Production uses managed secrets, least-privilege identities, monitoring, encrypted backups, and controlled access. Local tools must not point to production by default.

## Acceptance
- [ ] No secrets in repository, Git history, frontend bundle, or source maps.
- [ ] `.env.example` has placeholders only.
- [ ] Production secrets are in a managed secret store.
- [ ] Database/storage credentials are least privilege.
- [ ] Rotation/revocation has been tested.
- [ ] Secret scanning runs in CI.
