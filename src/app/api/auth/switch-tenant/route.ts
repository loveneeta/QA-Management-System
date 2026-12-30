import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, sessionDigest, switchSessionTenant, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit";

const schema = z.object({
  targetTenantId: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const currentSession = await getSession(sessionId);
  if (!currentSession) {
    return NextResponse.json({ error: "Session expired or invalid" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid tenant ID" }, { status: 400 });
  }

  try {
    const updated = await switchSessionTenant(sessionId, parsed.data.targetTenantId);
    if (!updated) {
      return NextResponse.json({ error: "Failed to switch tenant" }, { status: 400 });
    }

    await recordAuditEvent({
      tenantId: updated.user.tenantId,
      userId: updated.user.userId,
      actorRole: updated.user.roleId,
      action: "AUTH_SWITCH_TENANT",
      entityType: "session",
      entityId: sessionDigest(sessionId),
      changes: {
        fromTenantId: currentSession.user.tenantId,
        toTenantId: updated.user.tenantId,
      },
    });

    return NextResponse.json({ success: true, user: updated.user });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Access denied to tenant.";
    return NextResponse.json({ error: message }, { status: 403 });
  }
}
