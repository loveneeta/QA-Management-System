import { createRealtimeClient, type SealedLiveQuery } from "@neon/realtime/client";
import { drizzleParsers } from "@neon/realtime-drizzle/client";
import type { LiveMessage } from "@/db/schema";

const realtimeUrl =
  process.env.NEXT_PUBLIC_NEON_REALTIME_URL || "";

export function getRealtimeClient(url?: string) {
  return createRealtimeClient({
    url: url || realtimeUrl,
    parsers: { ...drizzleParsers },
  });
}

export type { SealedLiveQuery, LiveMessage };
