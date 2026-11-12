import { NextRequest, NextResponse } from "next/server";
import { realtime, liveMessagesQuery } from "@/lib/realtime/server";
import { adminDb } from "@/db";
import { liveMessages } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (
    !process.env.NEON_REALTIME_SECRET ||
    process.env.NEON_REALTIME_SECRET === "nrt_live_1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
  ) {
    return NextResponse.json(
      { error: "Neon Realtime secret is not configured" },
      { status: 503 }
    );
  }
  const channel = req.nextUrl.searchParams.get("channel") || "general";
  const query = liveMessagesQuery(channel);
  const sealedQuery = await realtime.seal({ query });

  return NextResponse.json({
    success: true,
    channel,
    sealedQuery,
    realtimeUrl: process.env.NEXT_PUBLIC_NEON_REALTIME_URL || process.env.NEON_REALTIME_URL,
  });
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { channel = "general", content } = body;
  if (!content) {
    return NextResponse.json({ error: "Content is required" }, { status: 400 });
  }

  const [inserted] = await adminDb
    .insert(liveMessages)
    .values({
      channel,
      content,
    })
    .returning();

  return NextResponse.json({
    success: true,
    message: inserted,
  });
}
