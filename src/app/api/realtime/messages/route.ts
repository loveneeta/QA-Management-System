import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { getRealtimeClient, isRealtimeConfigured, liveMessagesQuery } from "@/lib/realtime/server";
import { withTenantContext } from "@/db";

export const dynamic = "force-dynamic";

const messageSchema = z.object({
  channel: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/).default("general"),
  content: z.string().trim().min(1).max(2000),
});

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!session.user.isSuperAdmin && !["qc:read_all", "qc:read_assigned", "company:manage_settings"].some((p) => hasPermission(session.user.roleId, p))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  if (!isRealtimeConfigured()) {
    return NextResponse.json(
      { error: "Neon Realtime secret is not configured" },
      { status: 503 }
    );
  }

  const rawChannel = req.nextUrl.searchParams.get("channel") || "general";
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(rawChannel)) {
    return NextResponse.json({ error: "Invalid channel identifier." }, { status: 400 });
  }

  const realtime = getRealtimeClient();
  const query = liveMessagesQuery(rawChannel, session.user.tenantId);
  const sealedQuery = await realtime.seal({ query });

  return NextResponse.json(
    {
      success: true,
      channel: rawChannel,
      sealedQuery,
      realtimeUrl: process.env.NEXT_PUBLIC_NEON_REALTIME_URL || process.env.NEON_REALTIME_URL,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const canPost =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "qc:read_assigned") ||
    hasPermission(session.user.roleId, "company:manage_settings");
  if (!canPost) {
    return NextResponse.json({ error: "Forbidden: Insufficient permissions." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = messageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const tenantId = session.user.tenantId;
  const scopedChannel = `${tenantId}:${parsed.data.channel}`;

  const inserted = await withTenantContext(
    { tenantId, userId: session.user.userId, isSuperAdmin: session.user.isSuperAdmin },
    async (client) => {
      const res = await client.query(
        `INSERT INTO live_messages (channel, content, tenant_id, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, channel, content, created_at`,
        [scopedChannel, parsed.data.content, tenantId, session.user.userId]
      );
      return res.rows[0];
    }
  );

  return NextResponse.json({
    success: true,
    message: { ...inserted, channel: parsed.data.channel },
  });
}
