/**
 * Demo data seeding is intentionally disabled in this repository's production
 * release workflow. Use controlled tenant/user provisioning instead.
 *
 * This guard is retained as a clear failure for older deployment runbooks that
 * may still invoke `npm run db:seed-demo`.
 */
if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
  console.error("Refusing to seed demo data in a production environment.");
  process.exitCode = 1;
} else {
  console.error(
    "Demo seeding has been retired. Create tenants, users, and factory master data through the authenticated administration workflow."
  );
  process.exitCode = 1;
}
