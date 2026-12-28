import pg from "pg";
import { OPERATIONS_DDL } from "./operations_schema";
import { SAMPLING_DDL } from "./sampling_schema";

/** npm run db:migrate:operations. Adds the new tables, and switches on sample-based lot acceptance. Safe to run twice. */
async function main() {
  if (!process.env.DATABASE_ADMIN_URL) throw new Error("DATABASE_ADMIN_URL is required.");
  const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  try { await client.query("BEGIN"); await client.query(OPERATIONS_DDL); await client.query(SAMPLING_DDL); await client.query("COMMIT"); console.log("Production log, tools, buyer inspections, cartons, alerts and lot sampling are on."); }
  catch (error) { await client.query("ROLLBACK"); throw error; } finally { await client.end(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
