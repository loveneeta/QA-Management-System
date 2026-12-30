import pg from "pg";
import { SAMPLING_DDL, UNDO_SAMPLING_DDL } from "./sampling_schema";

/** npm run db:migrate:sampling, or add "-- --undo" to put the original rule back. */
async function main() {
  if (!process.env.DATABASE_ADMIN_URL) throw new Error("DATABASE_ADMIN_URL is required.");
  const undo = process.argv.includes("--undo"), client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  try { await client.query("BEGIN"); await client.query(undo ? UNDO_SAMPLING_DDL : SAMPLING_DDL); await client.query("COMMIT"); console.log(undo ? "Original dispatch rule restored." : "Sample-based lot acceptance is on."); }
  catch (error) { await client.query("ROLLBACK"); throw error; } finally { await client.end(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
