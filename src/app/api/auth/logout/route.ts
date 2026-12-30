import { NextRequest, NextResponse } from "next/server";
import { getSession, revokeSession, sessionDigest, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit";

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";

  if (sessionId) {
    const session = await getSession(sessionId);
    if (session) {
      await recordAuditEvent({
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        actorRole: session.user.roleId,
        action: "AUTH_LOGOUT",
        entityType: "session",
        entityId: sessionDigest(sessionId),
        ipAddress: ip,
      });
    }
    await revokeSession(sessionId);
  }

  const response = NextResponse.json({ success: true, message: "Logged out successfully." });
  response.cookies.delete(SESSION_COOKIE_NAME);
  return response;
}
