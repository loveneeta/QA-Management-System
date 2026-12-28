import type { Pool, PoolClient } from "pg";

/** The work screen and product steps need scripts/migrate_work.ts first. */
export const workReady = async (client: PoolClient | Pool): Promise<boolean> => (await client.query("SELECT to_regclass('public.work_moves') IS NOT NULL ok")).rows[0].ok === true;
