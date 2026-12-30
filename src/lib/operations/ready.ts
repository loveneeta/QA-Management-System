import type { PoolClient } from "pg";

/** Production log, measuring tools, buyer inspections, cartons and outside alerts need scripts/migrate_operations.ts first. */
export async function operationsReady(client: PoolClient): Promise<boolean> {
  return (await client.query("SELECT to_regclass('public.production_logs') IS NOT NULL ok")).rows[0].ok === true;
}
export const NOT_READY = "This is built, but it needs one database update before it can be used.";
