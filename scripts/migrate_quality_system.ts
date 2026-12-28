import pg from "pg";
import { INDEX_DDL, QUALITY_SYSTEM_DDL } from "./quality_system_schema";

/** npm run db:migrate:quality-system. Adds the ISO 9001 records and the missing indexes. Safe to run twice. */
async function main() {
  if (!process.env.DATABASE_ADMIN_URL) throw new Error("DATABASE_ADMIN_URL is required.");
  const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  try { await client.query("BEGIN"); await client.query(QUALITY_SYSTEM_DDL); await client.query(INDEX_DDL); await client.query("COMMIT"); await client.query("ANALYZE"); console.log("ISO 9001 records and indexes are in place."); }
  catch (error) { await client.query("ROLLBACK"); throw error; } finally { await client.end(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
