import pg from "pg";
import { applyCanonicalSchema } from "./canonical_schema";

const { Client } = pg;

async function main() {
  console.log("=== Setting up PostgreSQL for QA Management System ===");

  const host = process.env.PGHOST || "127.0.0.1";
  const port = parseInt(process.env.PGPORT || process.env.DATABASE_PORT || "5434", 10);
  // This script gives the database users passwords that are written in the code. It is for a developer's own computer only.
  if (!["127.0.0.1", "localhost", "::1"].includes(host) || process.env.APP_ENV === "production" || process.env.NODE_ENV === "production") {
    console.error("Stopped: db:setup is only for a database on your own computer. For an online database use npm run online:setup.");
    process.exit(1);
  }
  const superuser = process.env.PG_SUPERUSER || "postgres";
  const superuserPassword = process.env.PG_SUPERUSER_PASSWORD || "";

  // 1. Connect as superuser to 'postgres'
  const superuserClient = new Client({
    host,
    port,
    user: superuser,
    ...(superuserPassword ? { password: superuserPassword } : {}),
    database: "postgres",
  });
  await superuserClient.connect();

  const dbCheck = await superuserClient.query(
    "SELECT 1 FROM pg_database WHERE datname = 'qa_management'"
  );
  if (dbCheck.rows.length === 0) {
    console.log("Creating database 'qa_management'...");
    await superuserClient.query("CREATE DATABASE qa_management WITH ENCODING 'UTF8'");
  } else {
    console.log("Database 'qa_management' already exists.");
  }

  console.log("Configuring database roles...");
  await superuserClient.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qa_admin') THEN
        CREATE ROLE qa_admin WITH LOGIN PASSWORD 'qa_admin_local_pw_2026' CREATEDB BYPASSRLS;
      ELSE
        ALTER ROLE qa_admin WITH LOGIN PASSWORD 'qa_admin_local_pw_2026' BYPASSRLS;
      END IF;

      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qa_app_user') THEN
        CREATE ROLE qa_app_user WITH LOGIN PASSWORD 'qa_app_local_pw_2026' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      ELSE
        ALTER ROLE qa_app_user WITH LOGIN PASSWORD 'qa_app_local_pw_2026' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
      END IF;
    END
    $$;
  `);

  await superuserClient.query(`ALTER ROLE qa_admin BYPASSRLS;`);
  await superuserClient.query(`ALTER DATABASE qa_management OWNER TO qa_admin;`);
  await superuserClient.end();

  // 2. Connect as superuser to 'qa_management' to create extensions and grant privileges
  const superuserDbClient = new Client({
    host,
    port,
    user: superuser,
    ...(superuserPassword ? { password: superuserPassword } : {}),
    database: "qa_management",
  });
  await superuserDbClient.connect();
  await superuserDbClient.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);
  await superuserDbClient.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto";`);
  await superuserDbClient.query(`GRANT ALL ON SCHEMA public TO qa_admin;`);
  await superuserDbClient.end();

  // 3. Connect to qa_management as qa_admin to create canonical schema and tables
  console.log("Connecting to 'qa_management' as qa_admin...");
  const adminClient = new Client({
    host,
    port,
    user: "qa_admin",
    password: "qa_admin_local_pw_2026",
    database: "qa_management",
  });
  await adminClient.connect();

  console.log("Applying complete canonical schema, tables, triggers, and RLS policies...");
  await applyCanonicalSchema(adminClient);

  await adminClient.end();
  console.log("=== PostgreSQL Database & Security Setup Complete ===");
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
