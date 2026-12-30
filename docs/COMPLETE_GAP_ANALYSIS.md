> Written on or before 21 December 2026 and out of date. The current status is in REQUIREMENT_TRACEABILITY_MATRIX.md.

# Complete Gap Analysis — QA Management System

Last updated: 2026-12-21 (First Execution Checkpoint)

## Executive Summary
The core PRD v1.0 manufacturing QC workflow (M1–M14) is substantially functional and passes 16 of 17 automated test suites (347 passing checks, 1 precondition failure in M15). The repository now compiles cleanly (`tsc`, `lint`, `next build` all exit 0) after fixing two blocking defects in `src/app/api/quality/route.ts`.

However, major gaps remain before production acceptance across **security hardening**, **M16 evidence integrity**, **M17 product-specific testing/photography**, **M18–M21 enhancements**, **M22 WhatsApp integration**, and **M23 application-wide performance engineering**.

## Gap Summary by Milestone

| Milestone | Key Implemented Assets | Critical Remaining Gaps |
| :--- | :--- | :--- |
| **Core Security & Auth** | Argon2id, RLS (35 tables), CSRF middleware, WORM audit logs | Fix `/storage/[...path]` bypass (BUG-003), login DB rate limiter (BUG-008), inspection GET RBAC (BUG-007), hardcoded realtime secret (BUG-011), MFA enrollment endpoints, npm audit remediation (BUG-016). |
| **M16 — Compliance & Evidence** | Synthetic camera fallback removed in UI | Server-side magic-byte/size/dimension validation, server-side watermark burning, reject bad `defectId`, block self-approval (BUG-006), fix synthetic CAD PDF fallback (BUG-012), physical camera UAT. |
| **M17 — Photography & Testing** | Basic `qc_checklists` GET | Schema & APIs for `qc_photo_templates`, `qc_test_templates`, `qc_product_test_configs`, `qc_test_results`; version control; category framing overlays; mandatory photo category gating; product-owner-approved test limits. |
| **M18 — Defect Management** | `quality_defect_taxonomy`, `quality_recurrence_settings`, 90-day recurrence & post-CAPA queries | Wire taxonomy into Inline/Midline/Final QC defect entry; `qc_defect_patterns` similarity review/merge/dismiss workflow; automatic recurrence notifications; automated M18 test suite. |
| **M19 — Complaint Portal** | `quality_cases` CRUD, own-ticket RLS/filtering, `/quality` UI | Mandatory complaint photo attachment pipeline; QR-code entry links; full 9-state lifecycle from Addendum §8.5; assignment/resolution/reopen notifications; mobile-optimized dedicated `/complaints` intake flow. |
| **M20 — CAPA Management** | `quality_case_actions`, independent closure guard, `quality_case_events` append-only log | Separate suspected vs confirmed root cause; before/after CAPA evidence attachments; automated overdue escalation job; richer UI matching Design Style Guide v1.1 (currently unstyled utility layout in `/quality`). |
| **M21 — Factory Analytics** | Floor/dept/weekly SQL tables, formula-escaped CSV export | Interactive trend charts & factory heatmaps; product-wise rejection/rework rates with explicit denominators; unified complaint + inspection + defect views; fix `POST /api/reports/export` ignoring `reportType` and add CSV formula escaping. |
| **M22 — WhatsApp Integration** | None | `whatsapp_messages` schema, HMAC webhook verification, guided intake state machine, media fetch/storage, employee verification, idempotency keys, retries, admin config UI (live sending blocked pending external Meta/provider credentials). |
| **M23 — Performance** | Debounced search, abortable fetch, pagination & skeleton on `/quality` | Image compression & AVIF/WebP derivatives (preserve original); request coalescing & tenant-safe caching; table virtualization; background job queue for exports/derivatives/notifications; OpenTelemetry tracing; slow-query `EXPLAIN` audit. |
| **M24 — Final Acceptance** | M1–M14 tests pass | Provision `NOBLE_UAT` / fix M15; write M16–M23 automated & negative security tests; full regression; mobile responsive QA; production runbook & FAT sign-off. |
