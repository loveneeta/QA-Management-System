# Extended development checkpoint (testing deferred by owner)

Baseline: M18–M23 ZIP. No live deployment or migration performed.

Added source implementations: tenant-scoped defect taxonomy administration (standalone catalogue, not yet enforced in inspection entry); assigned case/action visibility; multiple CAPA action items with owner, due date, completion note and transactional history; closure blocked while action items remain incomplete; manager audit history for current page; overdue case view; post-closure defect recurrence query for defect-linked CAPA; weekly inspection and case trend tables; CSV export of displayed analytics with formula escaping; quality route loading boundary and supporting indexes. Migration command: `npm run db:migrate:quality` after configuring DATABASE_ADMIN_URL in a staging environment.

Decisions: weekly buckets and existing 90-day reporting window; post-closure recurrence uses last case update as closure timestamp; CSV exports current returned data, not an unrestricted full dataset. Existing role model retained. No new dependencies.

Outstanding: complaint photo upload and QR access, notification delivery and escalation, taxonomy integration into inspection entry, richer defect grouping and historical recurrence, combined department complaint analysis and heatmaps, application-wide performance optimization, image derivatives, background jobs and telemetry. M17/M22/M24 are outside this requested milestone subset. M16 remains unverified. All new and existing behavior requires compilation, migration and acceptance testing before production. No tests run in this checkpoint. Do not deploy without verification.
