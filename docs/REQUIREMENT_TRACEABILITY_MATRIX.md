# Requirement Traceability Matrix — QA Management System

Last updated: 2026-12-21 (First Execution Checkpoint)  
Sources of truth: `01_Original_PRD_v1.0_source.txt`, `02_PRD_Addendum_v1.2.docx`, `03_TRD_v1.0.md`, `05_Implementation_Plan_v1.1.docx`, `06_Security_Documents/`.

Status definitions:
- `IMPLEMENTED AND VERIFIED` — Code exists and verified by automated tests or live execution in this checkpoint.
- `IMPLEMENTED BUT UNVERIFIED` — Code exists, compiles, and builds, but end-to-end automated/functional verification not yet executed.
- `PARTIALLY IMPLEMENTED` — Some required behavior exists; key clauses missing.
- `NOT IMPLEMENTED` — No implementation present.
- `BLOCKED BY EXTERNAL DEPENDENCY` — Requires external credentials, hardware, or product owner approval.
- `OUT OF SCOPE` — Explicitly excluded from approved PRD/Addendum.

## Baseline PRD v1.0 & M1–M15 Modules

| Req ID | Module / Requirement | Evidence | Status |
| :--- | :--- | :--- | :--- |
| PRD-01 | Argon2id authentication & session management | `src/lib/auth/*`, M1 38/38 pass | IMPLEMENTED AND VERIFIED |
| PRD-02 | TOTP MFA verification & enrollment | Login verifies TOTP if enabled; **no enrollment/disable API** | PARTIALLY IMPLEMENTED |
| PRD-03 | Multi-company management & tenant switching | `src/app/api/company`, `switch-tenant`, M2 38/38 pass | IMPLEMENTED AND VERIFIED |
| PRD-04 | RBAC & PostgreSQL forced RLS (35 tables) | `roles.ts`, `canonical_schema.ts`, M1/M2 pass; see BUG-007/BUG-003 | PARTIALLY IMPLEMENTED |
| PRD-05 | Product, category, customer, floor, dept masters | M2/M3 pass | IMPLEMENTED AND VERIFIED |
| PRD-06 | Production orders & multi-line batches | M3 32/32 pass | IMPLEMENTED AND VERIFIED |
| PRD-07 | Technical CAD drawings & versioning | M3 pass; fallback PDF issue (BUG-012) | PARTIALLY IMPLEMENTED |
| PRD-08 | Inline QC (First-5 protocol) | `InlineQCModule.tsx`, M4 24/24 pass | IMPLEMENTED AND VERIFIED |
| PRD-09 | Midline QC & sampling rules | `MidlineQCModule.tsx`, M7 24/24 pass | IMPLEMENTED AND VERIFIED |
| PRD-10 | Final QC & inspection approval | `FinalQCModule.tsx`, M8 24/24 pass; lacks self-approval block (BUG-006) | PARTIALLY IMPLEMENTED |
| PRD-11 | Rework & reinspection lifecycle | `ReworkModule.tsx`, M6 24/24 pass | IMPLEMENTED AND VERIFIED |
| PRD-12 | Rejection & disposition workflow | `/api/qc/rejections`, M6/M13 pass | IMPLEMENTED AND VERIFIED |
| PRD-13 | Dispatch clearance, partial shipments, reconciliation | `/api/dispatch/*`, M8/M11/M13 pass | IMPLEMENTED AND VERIFIED |
| PRD-14 | Dashboards, KPIs, FPY & reporting | `/api/reports/*`, M9/M11 pass; `export` ignores `reportType` (BUG-009) | PARTIALLY IMPLEMENTED |
| PRD-15 | Immutable append-only audit trail | `audit_logs` trigger, M1/M10 pass | IMPLEMENTED AND VERIFIED |
| PRD-16 | All 6 manufacturing stages (Phase 1+2) | M12 9/9 pass, M13 pass | IMPLEMENTED AND VERIFIED |
| PRD-17 | Storage abstraction (Local/S3/R2) | M12 storage 8/8 pass; live S3/R2 untested | PARTIALLY IMPLEMENTED |
| PRD-18 | Senior QA UAT tenant isolation (`NOBLE_UAT`) | M15 fails (needs `provision_senior_qa.ts`) | IMPLEMENTED BUT UNVERIFIED |

## Milestone M16–M24 (PRD Addendum v1.2)

| Req ID | Milestone / Requirement | Evidence | Status |
| :--- | :--- | :--- | :--- |
| M16-01 | Remove synthetic camera fallback | `CameraEvidenceModal.tsx` requires live camera track | IMPLEMENTED BUT UNVERIFIED |
| M16-02 | Server-side evidence integrity (magic bytes, dimensions, server watermark) | `src/lib/evidence/index.ts` lacks validation & server watermarking (BUG-004) | PARTIALLY IMPLEMENTED |
| M16-03 | Inspection amendment & approval workflow (SoD self-approval block) | Missing self-approval check & amendment flow (BUG-006) | PARTIALLY IMPLEMENTED |
| M16-04 | Physical camera capture verification on hardware | Needs real device/browser UAT | BLOCKED BY EXTERNAL DEPENDENCY |
| M17-01 | Category-specific camera framing & mandatory photo categories | Not in DB or `CameraEvidenceModal.tsx` | NOT IMPLEMENTED |
| M17-02 | Product-specific testing engine (`qc_test_templates`, `qc_product_test_configs`, `qc_test_results`) | Only basic `GET /api/qc/checklists` exists | NOT IMPLEMENTED |
| M17-03 | Template version control & historical preservation | Not implemented | NOT IMPLEMENTED |
| M17-04 | Approved engineering test limits per product category | Requires QA/product owner approval (Addendum 4.2) | BLOCKED BY EXTERNAL DEPENDENCY |
| M18-01 | Tenant defect taxonomy administration | `quality_defect_taxonomy` + `/api/quality` POST `taxonomy` (compiles, 200 GET) | IMPLEMENTED BUT UNVERIFIED |
| M18-02 | Integrate taxonomy into inspection entry forms | Not wired into Inline/Midline/Final QC | NOT IMPLEMENTED |
| M18-03 | Recurring defect detection & configurable threshold | `quality_recurrence_settings` + 90-day SKU/code query | IMPLEMENTED BUT UNVERIFIED |
| M18-04 | Automatic recurrence notifications & similar defect grouping (`qc_defect_patterns`) | Not implemented | NOT IMPLEMENTED |
| M18-05 | Post-CAPA recurrence monitoring | `postClosure` query in `/api/quality` | IMPLEMENTED BUT UNVERIFIED |
| M19-01 | Employee complaint submission & own-ticket visibility | `quality_cases` + `/api/quality` + `/quality` page | IMPLEMENTED BUT UNVERIFIED |
| M19-02 | Mandatory complaint photo attachments & storage | Not implemented | NOT IMPLEMENTED |
| M19-03 | Secure QR-based complaint access | Not implemented | NOT IMPLEMENTED |
| M19-04 | Assignment, resolution & reopening notifications | Not implemented | NOT IMPLEMENTED |
| M20-01 | CAPA creation, RCA, corrective/preventive actions, closure | `/api/quality` status transitions & independent closure check | IMPLEMENTED BUT UNVERIFIED |
| M20-02 | Multiple action items & premature closure block | `quality_case_actions` + server check blocking close/resolve | IMPLEMENTED BUT UNVERIFIED |
| M20-03 | Separate suspected vs confirmed root cause | Single `root_cause` field currently | PARTIALLY IMPLEMENTED |
| M20-04 | Automatic overdue escalation & before/after CAPA evidence | Overdue list exists; no escalation job or evidence link | PARTIALLY IMPLEMENTED |
| M20-05 | Append-only CAPA audit history | `quality_case_events` (SELECT/INSERT only for `qa_app_user`) | IMPLEMENTED BUT UNVERIFIED |
| M21-01 | Floor/department analytics & weekly trends | `/api/quality` SQL aggregations + formula-escaped CSV export | IMPLEMENTED BUT UNVERIFIED |
| M21-02 | Factory quality heatmaps & interactive trend charts | Plain HTML tables only in `/quality` | NOT IMPLEMENTED |
| M21-03 | Combined complaint + inspection + defect + product-wise rates | Separate summary tables; missing unified rates with denominators | PARTIALLY IMPLEMENTED |
| M22-01 | WhatsApp Business API webhook, guided intake, media, idempotency, retries | No files or schema exist | NOT IMPLEMENTED |
| M22-02 | Live WhatsApp Business credentials & provider approval | Requires Meta/provider account & webhook secret | BLOCKED BY EXTERNAL DEPENDENCY |
| M23-01 | Pagination, debounced search, abortable fetch, skeleton on `/quality` | Implemented in `src/app/quality/page.tsx` & `loading.tsx` | IMPLEMENTED BUT UNVERIFIED |
| M23-02 | Image compression & AVIF/WebP derivatives (preserve original) | Not implemented (`sharp` not installed) | NOT IMPLEMENTED |
| M23-03 | Tenant-safe API caching, request coalescing, table virtualization | Not implemented | NOT IMPLEMENTED |
| M23-04 | Background report/export jobs, retries, OpenTelemetry tracing | Not implemented | NOT IMPLEMENTED |
| M24-01 | Full regression (M1–M23), migrations, security, perf, responsive & FAT docs | M1–M14 pass (347 checks), M15 blocked by seed script; M16–M23 pending | PARTIALLY IMPLEMENTED |
| OOS-01 | ERP (inventory, purchasing, accounting), AI defect detection | Excluded per PRD Addendum §17 | OUT OF SCOPE |
