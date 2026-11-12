import { adminPool } from "../src/db";

async function main() {
  const client = await adminPool.connect();
  try {
    console.log("Creating live_messages table on Neon...");
    await client.query(`
      CREATE TABLE IF NOT EXISTS live_messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        channel VARCHAR(100) NOT NULL,
        content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const check = await client.query(`
      SELECT table_name FROM information_schema.tables WHERE table_name = 'live_messages';
    `);
    console.log("Verified table:", check.rows[0]);
  } finally {
    client.release();
    await adminPool.end();
  }
}

main().catch(err => {
  console.error("Failed:", err);
  process.exit(1);
});
