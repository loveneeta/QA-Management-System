import { createRealtime } from "@neon/realtime/server";
import { drizzleAdapter } from "@neon/realtime-drizzle";
import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { adminDb } from "@/db";
import { liveMessages, type LiveMessage } from "@/db/schema";

const realtimeUrl = process.env.NEON_REALTIME_URL || "";
// Provide a valid base64url 32-byte fallback secret during build/testing when unconfigured
const realtimeSecret =
  process.env.NEON_REALTIME_SECRET || "nrt_live_1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

export const realtime = realtimeUrl
  ? createRealtime({
      url: realtimeUrl,
      secret: realtimeSecret,
      db: "neondb",
      adapter: drizzleAdapter(),
    })
  : createRealtime({
      secret: realtimeSecret,
      db: "neondb",
      adapter: drizzleAdapter(),
    });

export function liveMessagesQuery(channel: string = "general") {
  return adminDb
    .select(getTableColumns(liveMessages))
    .from(liveMessages)
    .where(eq(liveMessages.channel, channel))
    .orderBy(desc(liveMessages.created_at))
    .limit(50);
}

export const txid = sql<string>`pg_current_xact_id()::text`;
