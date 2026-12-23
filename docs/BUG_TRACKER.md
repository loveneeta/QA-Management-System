# Bug Tracker — QA Management System

Last updated: 2026-12-21 (First Execution Checkpoint)

| Bug ID | Affected Module | Severity | Status | Description |
| :--- | :--- | :--- | :--- | :--- |
| BUG-001 | M18–M21 (`/api/quality`) | Critical | **FIXED & VERIFIED** | Syntax error on line 63 (unescaped single quotes around `'active'`) crashed compilation of `/api/quality` and poisoned Next.js dev mode across `/` and `/quality`. |
| BUG-002 | M18–M21 (`/api/quality`) | High | **FIXED & VERIFIED** | TypeScript `TS2345` errors on lines 15 & 39 (`tenantId: string | null` not narrowed after guard). |
| BUG-003 | Storage (`/storage/[...path]`) | Critical | OPEN | Fallback handler retrieves arbitrary files under tenant storage without privileged-role check or SHA-256 verification, potentially allowing non-privileged users to read `orig_*` raw evidence directly. |
| BUG-004 | Evidence Upload (`/api/qc/evidence/upload`, `src/lib/evidence/index.ts`) | High | OPEN | Server trusts client-supplied data URI MIME type, does not validate image magic bytes/dimensions/size limits, and uses client-supplied watermarked buffer (falling back to original buffer when omitted) instead of generating server-side watermarked/compressed derivatives. |
| BUG-005 | Evidence Upload (`/api/qc/evidence/upload`) | Medium | OPEN | `defectId` mismatch (wrong tenant/inspection) is silently ignored instead of returning 400/404; `reworkOrderId` is validated by schema but not persisted or verified. |
| BUG-006 | Inspection Approval (`/api/qc/inspections/[id]/approve`) | High | OPEN | Segregation of duties checks `qc:approve` role but does not block an inspector/manager from approving their own inspection (`inspector_id === session.user.userId`) or enforcing valid prior state transitions. |
| BUG-007 | Inspection Detail (`/api/qc/inspections/[id]` GET) | High | OPEN | Missing role permission check on GET; `EMPLOYEE_REPORTER` with no QC read permission can fetch tenant inspections by UUID. |
| BUG-008 | Auth Rate Limiting (`/api/auth/login`) | High | OPEN | Login uses in-memory `checkRateLimit` rather than PostgreSQL-backed `rateLimiter`, so brute-force limits are not shared across serverless instances; trusts raw `x-forwarded-for`. |
| BUG-009 | Reports Export (`/api/reports/export`) | Medium | OPEN | Accepts `reportType` (`inspections`, `kpi_summary`, `defects`) but always queries `qc_inspections`; CSV output lacks formula-injection escaping (`=`, `+`, `-`, `@`) and quoting on some fields. |
| BUG-010 | Security Status (`/api/system/security-status`) | Medium | OPEN | Checks `"SUPER_ADMIN"` instead of `"PLATFORM_SUPER_ADMIN"`, probes `storage/evidence` instead of `storage/private`, and runs expensive `argon2.hash` on every GET request (CPU DoS vector). |
| BUG-011 | Realtime (`/lib/realtime/server.ts`) | High | OPEN | Contains hardcoded fallback secret `"nrt_live_1AAAA..."` and `liveMessagesQuery` uses `adminDb` (bypasses RLS) without tenant scoping. |
| BUG-012 | CAD View (`/cad/[fileName]`, `/api/products/[id]/drawings/[drawingId]/view`) | Medium | OPEN | Uses unescaped SQL `LIKE '%/' || $2` matching, generates hardcoded synthetic PDF tolerances (`R15`, `+/-2.00mm`, `"UAT SIMULATION ONLY"`) when files are absent, and `startxref` offset in `/cad/[fileName]` is approximate (`400 + streamLen`). |
| BUG-013 | Quality API (`/api/quality`) | Low | OPEN | Unauthenticated requests return `403` instead of `401`; `INSERT INTO quality_recurrence_settings VALUES($1,$2)` lacks explicit column list; `notifications` endpoint lacks role gating (`EMPLOYEE_REPORTER` can view tenant-wide defects/approvals). |
| BUG-014 | Evidence View (`/api/qc/evidence/[id]/view`) | Medium | OPEN | `Content-Disposition` interpolates `evidenceRecord.file_name` without sanitization; serves untrusted stored `mime_type` inline; does not record audit log on original evidence access. |
| BUG-015 | Tests (`tests/m15_senior_qa_uat_isolation.test.ts`) | Low | OPEN | Fails because `scripts/provision_senior_qa.ts` has not been executed to provision `senior.qa@noblecrafts.com` and `NOBLE_UAT` tenant in local DB. |
| BUG-016 | Dependencies (`npm audit`) | High | OPEN | 20 npm vulnerabilities reported (`16 moderate, 3 high, 1 critical`, including `cross-spawn` critical, `glob`, `eslint@8`, `drizzle-kit`, `@otplib` v12 deprecated). |

---

## Detailed Records — Fixed Bugs

### BUG-001 — Syntax error in `/api/quality/route.ts`
- **Affected module:** M18–M21 (`src/app/api/quality/route.ts`)
- **Severity:** Critical (blocks compilation & runtime)
- **Steps to reproduce:** Open `/quality` or run `npx tsc --noEmit` / `npm run lint` / `npm run build` on the uploaded baseline.
- **Expected behavior:** Module compiles and serves GET/POST requests cleanly.
- **Actual behavior:** Next.js/SWC failed with `Expected ',', got 'active'` at line 63; subsequent requests to `/` and `/quality` returned HTTP `500` in dev mode.
- **Root cause:** Unescaped single quotes inside a single-quoted SQL string literal: `'SELECT 1 FROM tenant_memberships ... AND status='active''`.
- **Affected files:** `src/app/api/quality/route.ts`
- **Implemented fix:** Changed outer JS string delimiter on line 63 to double quotes (`"SELECT ... AND status='active'"`).
- **Verification result:** Verified via `npx tsc --noEmit` (exit 0), `npm run lint` (exit 0), `npm run build` (exit 0), and live `GET /api/quality` (HTTP 200).
- **Regression impact:** None; unblocks `/quality` and `/api/quality` compilation.

### BUG-002 — TypeScript narrowing failure in `/api/quality/route.ts`
- **Affected module:** M18–M21 (`src/app/api/quality/route.ts`)
- **Severity:** High (blocks typecheck and production build)
- **Steps to reproduce:** Fix BUG-001 and run `npx tsc --noEmit`.
- **Expected behavior:** Typecheck exits 0.
- **Actual behavior:** Two `TS2345` errors on lines 15 and 39 (`tenantId: string | null` not assignable to `TenantContext`).
- **Root cause:** Narrowing `s?.user.tenantId` was lost after aliasing `const u = s.user`.
- **Affected files:** `src/app/api/quality/route.ts`
- **Implemented fix:** Extracted `const tenantId = s?.user.tenantId; if (!s || !tenantId) return null;` in `identity()`.
- **Verification result:** Verified via `npx tsc --noEmit` (exit 0) and `npm run build` (exit 0).
- **Regression impact:** None.

## Detailed Notes — Open Priority Bugs
- **BUG-003 (Critical):** `/storage/[...path]/route.ts` lines 78–97 allow direct retrieval of tenant files bypassing `evidence/[id]/view` RBAC and SHA-256 checks. Fix next by restricting `/storage/[...path]` strictly to non-evidence drawings or enforcing identical role/checksum checks.
- **BUG-004 (High):** `src/lib/evidence/index.ts` must validate magic bytes (`FFD8FF`, `89504E47`, `RIFF..WEBP`), reject SVGs/non-images, enforce byte size caps, and burn watermarks + generate AVIF/WebP/thumbnail derivatives server-side.
- **BUG-006 (High):** Add self-approval block (`insp.inspector_id === session.user.userId`) and state machine guard in `src/app/api/qc/inspections/[id]/approve/route.ts`.
- **BUG-007 (High):** Add `qc:read_all` / `qc:read_assigned` permission check to `GET /api/qc/inspections/[id]/route.ts` and scope `GET /api/system/notifications/route.ts` by role.
- **BUG-008 (High):** Switch `POST /api/auth/login` from in-memory `checkRateLimit` to DB-backed `rateLimiter`.
- **BUG-011 (High):** Remove hardcoded `nrt_live_1AAA...` fallback secret and add tenant scoping to `liveMessagesQuery`.
