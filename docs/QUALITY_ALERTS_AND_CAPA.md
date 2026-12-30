# Quality alerts and CAPA

The Quality page provides before/after evidence, separate suspected and confirmed
causes, related defect groups, weekly activity, floor heatmaps and product rates.
Evidence is stored privately and served through the audited evidence endpoint.

Managers can run an alert scan from Quality → Analytics. On Vercel the cron
configuration schedules the same scan daily at 07:00 UTC. Set CRON_SECRET in the
deployment environment; the endpoint requires its Bearer token. Other hosts
must schedule an authenticated GET to /api/cron/quality-alerts. Notifications are
deduplicated by case and due date, or product, defect and week. They appear in
the existing in-app notification feed.

The existing feature migration supplies CAPA evidence and root-cause columns.
Apply it in each target environment using DATABASE_ADMIN_URL and
`npm run db:migrate:features` after reviewing the migration. Configure private
storage and verify the restricted application role before release.

Related defects are grouped by configured category for review; records are not
automatically merged. Rates cover the last 90 days. Defects per 100 pieces and
complaints per 100 inspections have different denominators and are not pass limits.
