import { createRealtime } from "@neon/realtime/server";
import { drizzleAdapter } from "@neon/realtime-drizzle";
import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { adminDb } from "@/db";
import { liveMessages } from "@/db/schema";

/**
 * BUG-011 FIX: Hardcoded fallback secrets strictly removed.
 * Neon Realtime fails closed when NEON_REALTIME_SECRET is absent or too short.
 */
export function isRealtimeConfigured(): boolean {
  const secret = process.env.NEON_REALTIME_SECRET;
  return Boolean(secret && secret.length >= 32);
}

export function getRealtimeClient() {
  const secret = process.env.NEON_REALTIME_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SECURITY_VIOLATION: NEON_REALTIME_SECRET (>=32 chars) must be configured before using realtime features."
    );
  }
  const realtimeUrl = process.env.NEON_REALTIME_URL || "";
  return realtimeUrl
    ? createRealtime({
        url: realtimeUrl,
        secret,
        db: "neondb",
        adapter: drizzleAdapter(),
      })
    : createRealtime({
        secret,
        db: "neondb",
        adapter: drizzleAdapter(),
      });
}

/**
 * Strictly tenant-scoped channel query (prevents cross-company leakage).
 */
export function liveMessagesQuery(channel: string, tenantId: string) {
  return adminDb
    .select(getTableColumns(liveMessages))
    .from(liveMessages)
    .where(and(eq(liveMessages.channel, `${tenantId}:${channel}`)))
    .orderBy(desc(liveMessages.created_at))
    .limit(50);
}

export const txid = sql<string>`pg_current_xact_id()::text`;
