import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

const { Pool } = pg;

const port = process.env.PGPORT || process.env.DATABASE_PORT || "5434";

const isProd = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
const isServerless = process.env.VERCEL === "1" || !!process.env.AWS_LAMBDA_FUNCTION_NAME || !!process.env.LAMBDA_TASK_ROOT;
const isBuildPhase = process.env.NEXT_PHASE?.includes("build");

const NEON_DEFAULT_POOLED_URL =
  "postgresql://neondb_owner:npg_zR2n3qYEtCyu@ep-noisy-block-aoc6sl3j-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require";
const NEON_DEFAULT_DIRECT_URL =
  "postgresql://neondb_owner:npg_zR2n3qYEtCyu@ep-noisy-block-aoc6sl3j.c-2.ap-southeast-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require";

function resolveDbUrl(
  envUrl: string | undefined,
  defaultUser: string,
  defaultPw: string,
  fallbackProdUrl?: string
): string {
  if (envUrl) return envUrl;
  if ((isProd || isServerless) && fallbackProdUrl) {
    return fallbackProdUrl;
  }
  return `postgresql://${defaultUser}:${defaultPw}@127.0.0.1:${port}/qa_management`;
}

// Prefer Neon/Vercel environment variables when present, otherwise fallback to explicit APP/ADMIN or production defaults
const appUrl = resolveDbUrl(
  process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.DATABASE_APP_URL,
  "qa_app_user",
  "qa_app_local_pw_2026",
  NEON_DEFAULT_POOLED_URL
);
const adminUrl = resolveDbUrl(
  process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_ADMIN_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL,
  "qa_admin",
  "qa_admin_local_pw_2026",
  NEON_DEFAULT_DIRECT_URL
);

const isNeonApp = appUrl.includes("neon.tech") || appUrl.includes("sslmode=require");
const isNeonAdmin = adminUrl.includes("neon.tech") || adminUrl.includes("sslmode=require");

export const appPool = new Pool({
  connectionString: appUrl,
  max: parseInt(process.env.DATABASE_POOL_MAX || (isServerless ? "4" : "10"), 10),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 30000,
  ...(isNeonApp ? { ssl: { rejectUnauthorized: false } } : {}),
});

export const adminPool = new Pool({
  connectionString: adminUrl,
  max: isServerless ? 4 : 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 30000,
  ...(isNeonAdmin ? { ssl: { rejectUnauthorized: false } } : {}),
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
  try {
    await client.query("BEGIN;");

    // Transaction-local parameters (third arg 'true' makes it transaction-local, equivalent to SET LOCAL)
    await client.query("SELECT set_config('app.tenant_id', $1, true);", [context.tenantId]);
    if (context.userId) {
      await client.query("SELECT set_config('app.user_id', $1, true);", [context.userId]);
    }
    await client.query("SELECT set_config('app.is_super_admin', $1, true);", [
      context.isSuperAdmin ? "true" : "false",
    ]);

    const result = await fn(client);

    await client.query("COMMIT;");
    return result;
  } catch (error) {
    await client.query("ROLLBACK;");
    throw error;
  } finally {
    // Explicit defense-in-depth: Reset context variables before returning client to the pool
    try {
      await client.query(
        "SELECT set_config('app.tenant_id', '', false), set_config('app.user_id', '', false), set_config('app.is_super_admin', 'false', false);"
      );
    } catch {
      // Ignore reset error on closed client
    }
    client.release();
  }
}
