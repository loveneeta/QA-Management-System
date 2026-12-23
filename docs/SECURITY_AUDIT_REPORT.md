# Security Audit Report — First Execution Checkpoint

Date: 2026-12-21  
Baseline: Code review + automated M1/M10/M13 checks + `npm audit` + live CSRF/auth smoke checks.

> **Important:** This report does **not** certify production readiness. An independent penetration test and remediation of all Critical/High findings below are required before production go-live.

## Verified Controls
- **Password Hashing:** Argon2id (`@node-rs/argon2`) verified in M1 (38/38 passed).
- **Multi-Tenant RLS:** Forced RLS enabled on 35 tables including the 5 new `quality_*` tables; application role `qa_app_user` runs under `NOSUPERUSER` and `NOBYPASSRLS`.
- **Transaction-Local Tenant Context:** `withTenantContext()` uses `set_config('app.tenant_id', $1, true)` and resets context on pool release.
- **Append-Only Audit Trail:** `audit_logs` mutation blocker trigger verified; `quality_case_events` grants only `SELECT, INSERT` to `qa_app_user`.
- **Global CSRF Protection:** `src/middleware.ts` enforces Origin/Referer host matching on cookie-authenticated mutations (confirmed live: `POST /api/quality` without `Origin` returned `403`).
- **Evidence Checksum Verification:** `/api/qc/evidence/[id]/view` fails closed on SHA-256 mismatch and restricts `?variant=original` to privileged roles.
- **Environment Validator:** `src/lib/security/envValidator.ts` forbids insecure defaults and enforces >=32-char keys in production.

## Open Security Findings

| ID | Severity | Area | Finding & Remediation |
| :--- | :--- | :--- | :--- |
| BUG-003 | **Critical** | `/storage/[...path]` | Fallback serves arbitrary tenant storage files without privileged-role checks or SHA-256 verification, bypassing `evidence/[id]/view` protections for `orig_*` files. Restrict route or enforce full authorization + checksum check. |
| BUG-004 | **High** | Evidence Upload | Trusts client MIME type; lacks magic-byte/dimension/size validation; trusts client-supplied watermark instead of generating server-side watermark and derivatives. |
| BUG-006 | **High** | Inspection Approval | Missing self-approval check (`inspector_id === session.user.userId`) and state transition validation. |
| BUG-007 | **High** | Inspection GET | Missing RBAC permission check on `GET /api/qc/inspections/[id]` (and `GET /api/system/notifications`). |
| BUG-008 | **High** | Auth Rate Limit | `POST /api/auth/login` uses in-memory rate limiter rather than PostgreSQL-backed `rateLimiter`; raw `x-forwarded-for` trusted. |
| BUG-011 | **High** | Realtime Server | Hardcoded fallback secret `"nrt_live_1AAA..."` and RLS-bypassing `adminDb` query without tenant filter in `src/lib/realtime/server.ts`. |
| BUG-016 | **High** | Dependencies | `npm audit`: 20 vulnerabilities (`16 moderate, 3 high, 1 critical`, including `cross-spawn`). |
| BUG-009 | Medium | Report Export | Missing CSV formula-injection neutralization and quoting on some columns. |
| BUG-010 | Medium | Security Status | Wrong role string (`SUPER_ADMIN`), wrong storage path probe (`storage/evidence`), live Argon2id hashing on every GET (CPU DoS risk). |
| BUG-012 | Medium | CAD Endpoints | Unescaped SQL `LIKE '%/' || $2` matching; synthetic fallback PDF when real file is absent. |
| BUG-014 | Medium | Evidence View | Unsanitized `Content-Disposition` filename; inline untrusted MIME type; missing audit log on original evidence access. |
| SEC-012 | Medium | MFA Lifecycle | `verifyMfaToken` works during login, but no MFA enrollment/setup/recovery/disable endpoints exist under `/api/auth/`. |
| SEC-013 | Medium | Credential Hygiene | Per `docs/REMAINING_RELEASE_WORK.md`, a previously embedded cloud DB credential was removed from runtime config; confirm rotation in the database provider (cannot verify from local snapshot). |

## Required Actions Before Production
1. Fix BUG-003, BUG-004, BUG-006, BUG-007, BUG-008, and BUG-011 with negative security tests.
2. Add MFA enrollment & recovery endpoints.
3. Upgrade/patch vulnerable npm packages and re-run `npm audit` + full regression.
4. Rotate any previously exposed external database credentials and verify least-privilege Neon roles + TLS.
5. Perform independent penetration testing once M16–M23 are completed.
