import type { Pool, PoolClient } from "pg";

/** Sales order numbers, start dates, construction details, drawing marks and Production Staff need scripts/migrate_scope.ts first. */
export async function scopeReady(client: PoolClient | Pool): Promise<boolean> {
  return (await client.query("SELECT to_regclass('public.qc_drawing_marks') IS NOT NULL ok")).rows[0].ok === true;
}
