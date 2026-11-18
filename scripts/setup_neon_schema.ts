import { adminPool } from "../src/db";
import { applyCanonicalSchema } from "./canonical_schema";

/**
 * Production schema provisioning only.
 *
 * This script deliberately never inserts demo companies, demo users, fixed
 * passwords, factory floors, products, customers, orders, or sample checklists.
 * Provision the first real platform administrator using the controlled
 * bootstrap procedure documented in docs/PRODUCTION_DEPLOYMENT.md.
 */
async function main(): Promise<void> {
  const isProd = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  if (!isProd && process.env.ALLOW_SCHEMA_SETUP !== "true") {
    throw new Error(
      "Refusing schema provisioning outside production unless ALLOW_SCHEMA_SETUP=true is explicitly set."
    );
  }

  const client = await adminPool.connect();
  try {
    const version = await client.query("SELECT version();");
    console.log("Connected to PostgreSQL:", version.rows[0]?.version ?? "unknown");

    await client.query("BEGIN;");
    try {
      console.log("Applying canonical schema, constraints, triggers, and RLS policies...");
      await applyCanonicalSchema(client);
      await client.query("COMMIT;");
    } catch (error) {
      await client.query("ROLLBACK;");
      throw error;
    }

    console.log("Schema provisioning complete. No demo or sample records were created.");
  } finally {
    client.release();
    await adminPool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Schema provisioning failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});
