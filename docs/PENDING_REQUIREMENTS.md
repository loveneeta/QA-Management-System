> Written on or before 21 December 2026 and out of date. The current status is in REQUIREMENT_TRACEABILITY_MATRIX.md.

# Pending Requirements & External Blockers

Last updated: 2026-12-21

## Product Owner / Engineering Approvals Required
- **M17 Engineering Limits:** Approved test procedures, equipment, loads, durations, tolerances, and acceptance criteria per furniture category (PRD Addendum §4.2 explicitly prohibits inventing engineering limits).
- **M17 Photo Frame Standards:** Approved aspect ratios, reference silhouettes, and mandatory photo categories per product category.
- **M18 Recurrence Policy:** Default recurrence threshold, time window, and escalation recipients.
- **M19 Complaint Visibility:** Confirm whether reporters see only own tickets or department-wide tickets (Implementation Plan §12).
- **Evidence Retention:** Approved retention policy for originals vs presentation derivatives.

## External Dependencies / Blockers
- **M22 WhatsApp Business API:** Meta/BSP account approval, WhatsApp Business phone number, approved message templates, webhook secret, and API token are not configured in this environment.
- **Cloud Database Credentials:** Rotation of any previously embedded cloud DB credential (noted in `docs/REMAINING_RELEASE_WORK.md`) must be performed in Neon/cloud console.
- **Object Storage (S3/R2):** Production bucket credentials and signed-URL verification require staging/production keys; local disk storage is used for local verification.
- **Physical Camera & Low-End Mobile Testing:** Live hardware camera capture and throttled mobile/tablet UAT require physical devices.
- **Independent Penetration Test:** Required before sensitive production go-live.

## Unimplemented / Partial Engineering Scope
- Security fixes BUG-003 through BUG-016 (see `docs/BUG_TRACKER.md`).
- MFA enrollment / recovery / disable API routes.
- M17 schema, versioned testing engine, category camera frames, mandatory photo gates.
- M18 taxonomy integration into QC forms, defect pattern grouping/merge/dismiss, recurrence notifications.
- M19 complaint photo attachments, QR access flow, 9-state workflow, notifications, mobile intake UI.
- M20 suspected vs confirmed root cause, CAPA evidence attachments, overdue escalation job, styled UI.
- M21 heatmaps, interactive charts, unified defect/complaint/inspection product rates with denominators.
- M22 WhatsApp software architecture (webhook verification, guided state machine, idempotency, retries).
- M23 derivative image pipeline (AVIF/WebP), tenant-safe caching, request coalescing, virtualization, background jobs, OpenTelemetry tracing.
- M24 complete M16–M23 automated tests, full regression, production FAT sign-off.
