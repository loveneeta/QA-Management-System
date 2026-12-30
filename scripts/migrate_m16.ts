import { adminPool } from "../src/db";
import { M16_SECURITY_DDL } from "./m16_security_schema";

async function migrateM16() {
  console.log("=== Applying M16 Security Hardening Migration (idempotent) ===");
  const client = await adminPool.connect();
  try {
    await client.query("BEGIN;");
    await client.query(M16_SECURITY_DDL);
    await client.query("COMMIT;");
    console.log("=== M16 Security Hardening Migration Complete ===");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("M16 migration failed:", err);
    throw err;
  } finally {
    client.release();
    await adminPool.end();
  }
}

migrateM16().catch((err) => {
  console.error(err);
  process.exit(1);
});
