import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

const { Pool } = pg;
// A DATE has no time zone. Left to the driver it becomes local midnight, which turns into the day before once it is sent as UTC.
pg.types.setTypeParser(1082, (value) => value);

const port = process.env.PGPORT || process.env.DATABASE_PORT || "5434";

const isProd = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
const isServerless = process.env.VERCEL === "1" || !!process.env.AWS_LAMBDA_FUNCTION_NAME || !!process.env.LAMBDA_TASK_ROOT;
const isBuildPhase = process.env.NEXT_PHASE?.includes("build");

function resolveDbUrl(envUrl: string | undefined, defaultUser: string, defaultPw: string): string {
  if (envUrl) return envUrl;
  if (isProd || isServerless) {
    // Allow Next.js to import route modules during build without connecting.
    if (isBuildPhase) return "postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured";
    throw new Error("Production database connection environment variable is required");
  }
  return `postgresql://${defaultUser}:${defaultPw}@127.0.0.1:${port}/qa_management`;
}

const appUrl = resolveDbUrl(
  process.env.DATABASE_APP_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL,
  "qa_app_user", "qa_app_local_pw_2026"
);
const adminUrl = resolveDbUrl(
  process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL,
  "qa_admin", "qa_admin_local_pw_2026"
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
 * Strictly injects 'app.tenant_id' and 'app.user_id' transaction-locally using set_config(..., true).
 * Enforces reset on connection release to ensure zero connection-pool leakage.
 */
export async function withTenantContext<T>(
  context: TenantContext,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await appPool.connect();
  let broken = false;
  try {
    await client.query("BEGIN;");

    // Transaction-local parameters (third arg 'true' makes it transaction-local, equivalent to SET LOCAL), sent in one trip.
    // The two timeouts stop a stuck query, or a request that died half way, from holding a connection and its locks.
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.is_super_admin', $3, true),
              set_config('statement_timeout', '60000', true), set_config('idle_in_transaction_session_timeout', '60000', true);`,
      [context.tenantId, context.userId || "", context.isSuperAdmin ? "true" : "false"]
    );

    const result = await fn(client);

    await client.query("COMMIT;");
    return result;
  } catch (error) {
    // If even the rollback fails the connection is dead. Report the first error, and do not reuse the connection.
    await client.query("ROLLBACK;").catch(() => { broken = true; });
    throw error;
  } finally {
    // Explicit defense-in-depth: Reset context variables before returning client to the pool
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
