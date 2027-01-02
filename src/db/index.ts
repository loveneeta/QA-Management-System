import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

const { Pool } = pg;
// A DATE has no time zone. Left to the driver it becomes local midnight, which turns into the day before once it is sent as UTC.
pg.types.setTypeParser(1082, (value) => value);

const port = process.env.PGPORT || process.env.DATABASE_PORT || "5434";
const isProd = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
const isServerless =
  process.env.VERCEL === "1" ||
  !!process.env.AWS_LAMBDA_FUNCTION_NAME ||
  !!process.env.LAMBDA_TASK_ROOT;
const isBuildPhase = process.env.NEXT_PHASE?.includes("build") ?? false;

function requiredDatabaseUrl(
  explicitUrl: string | undefined,
  localUser: string,
  localPassword: string,
  label: string
): string {
  if (explicitUrl?.trim()) return explicitUrl.trim();

  // A Next.js build may import server modules without opening a database connection.
  // Runtime production/serverless execution must never silently connect using defaults.
  if (isProd || isServerless) {
    if (isBuildPhase) {
      return "postgresql://build-placeholder:build-placeholder@127.0.0.1:5432/build_placeholder";
    }
    throw new Error(
      `SECURITY_CONFIGURATION_ERROR: ${label} is missing. Configure a dedicated least-privilege PostgreSQL URL in the deployment environment.`
    );
  }

  return `postgresql://${encodeURIComponent(localUser)}:${encodeURIComponent(localPassword)}@127.0.0.1:${port}/qa_management`;
}

const appUrl = requiredDatabaseUrl(
  process.env.DATABASE_APP_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL,
  "qa_app_user",
  "qa_app_local_pw_2026",
  "DATABASE_APP_URL (or DATABASE_URL/POSTGRES_URL)"
);

const adminUrl = requiredDatabaseUrl(
  process.env.DATABASE_ADMIN_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL,
  "qa_admin",
  "qa_admin_local_pw_2026",
  "DATABASE_ADMIN_URL (or DATABASE_URL_UNPOOLED/POSTGRES_URL_NON_POOLING)"
);

const isNeonApp = appUrl.includes("neon.tech") || appUrl.includes("sslmode=require");
const isNeonAdmin = adminUrl.includes("neon.tech") || adminUrl.includes("sslmode=require");

export const appPool = new Pool({
  connectionString: appUrl,
  max: parseInt(process.env.DATABASE_POOL_MAX || (isServerless ? "4" : "10"), 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 30000,
  ...(isNeonApp ? { ssl: { rejectUnauthorized: true } } : {}),
});

export const adminPool = new Pool({
  connectionString: adminUrl,
  max: isServerless ? 4 : 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 30000,
  ...(isNeonAdmin ? { ssl: { rejectUnauthorized: true } } : {}),
});

export const adminDb = drizzle(adminPool, { schema });

export interface TenantContext {
  tenantId: string;
  userId?: string;
  isSuperAdmin?: boolean;
}

/**
 * Execute a unit of work inside a tenant-isolated transaction.
 * Tenant settings are transaction-local and reset before the pooled client is released.
 */
export async function withTenantContext<T>(
  context: TenantContext,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await appPool.connect();
  let broken = false;
  let transactionStarted = false;
  try {
    await client.query("BEGIN;");
    transactionStarted = true;

    // Transaction-local parameters (third arg 'true' makes it transaction-local, equivalent to SET LOCAL), sent in one trip.
    // The two timeouts stop a stuck query, or a request that died half way, from holding a connection and its locks.
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.is_super_admin', $3, true),
              set_config('statement_timeout', '60000', true), set_config('idle_in_transaction_session_timeout', '60000', true);`,
      [context.tenantId, context.userId || "", context.isSuperAdmin ? "true" : "false"]
    );

    const result = await fn(client);
    await client.query("COMMIT;");
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      // If even the rollback fails the connection is dead. Report the first error, and do not reuse the connection.
      await client.query("ROLLBACK;").catch(() => { broken = true; });
    }
    throw error;
  } finally {
    // Restore a known-safe session state before returning a connection to the pool.
    try {
      await client.query(
        "SELECT set_config('app.tenant_id', '', false), set_config('app.user_id', '', false), set_config('app.is_super_admin', 'false', false);"
      );
    } catch {
      broken = true;
    }
    client.release(broken);
  }
}
