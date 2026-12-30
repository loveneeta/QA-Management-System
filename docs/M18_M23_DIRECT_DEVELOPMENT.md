# Direct development checkpoint

M18: recurrence query on submitted inspection defects grouped by SKU and defect code, 90-day window, tenant configurable threshold, CAPA source link. Missing taxonomy administration, recurrence notifications and historical CAPA recurrence verification.
M19: authenticated complaint creation, own ticket list, manager assignment, resolution, closure/reopening, ticket search. Missing complaint photo upload, QR entry, notifications and assigned employee self-service.
M20: linked CAPA creation, owner, department, due date, root cause, corrective/preventive actions, independent closure, transactional case event history. Missing multiple action items, event history UI, overdue escalation and recurrence effectiveness tracking.
M21: floor/department inspection aggregates and complaint/CAPA status counts. Missing product trend charts, combined dimensional complaint analytics, heatmaps and exports.
M23: new module bounded pagination, debounced search, abortable requests, loading/empty/error states and indexes. Existing application-wide performance requirements remain open, including image derivatives, tracing and measured budgets.

## Installation
Use a staging database backup. Install dependencies, then run `npx tsx scripts/migrate_quality.ts` with DATABASE_ADMIN_URL set to the staging migration connection. Verify app role grants and forced RLS. New schema is also included in canonical setup. Do not run local setup against production. Run npm test, npm run lint, npx tsc --noEmit, npm run build. Open /quality from dashboard. No production deployment or migration executed.

## Verification
Six modified TypeScript/TSX files passed TypeScript transpile syntax diagnostics. npm ci --offline --ignore-scripts failed ENOTCACHED (zod). Full typecheck, build, lint, database and browser tests not performed. This is partial implementation, not milestone acceptance.

## Acceptance checks to execute
- Two tenants: verify case list, references, assignment and event writes cannot cross tenant boundaries.
- Employee reporter sees only own complaints and cannot create CAPA or change status.
- Manager assigns active member and department, resolves with required details, independent manager closes with effectiveness, then reopens.
- Verify recurrence excludes drafts, respects threshold and 90-day window, and CAPA links to correct defect.
- Compare aggregate totals to source inspections; verify pagination and retry under network failure.
- Check migration twice on staging, verify RLS and event append-only permissions including canonical setup grants.
