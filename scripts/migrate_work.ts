import pg from "pg";
import { WORK_DDL } from "./work_schema";

/** npm run db:migrate:scope. Safe to run twice. */
async function main() {
  if (!process.env.DATABASE_ADMIN_URL) throw new Error("DATABASE_ADMIN_URL is required.");
  const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  try { await client.query("BEGIN"); await client.query(WORK_DDL); await client.query("COMMIT"); console.log("Order, product and drawing details, and the Production Staff role, are in place."); }
  catch (error) { await client.query("ROLLBACK"); throw error; } finally { await client.end(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
