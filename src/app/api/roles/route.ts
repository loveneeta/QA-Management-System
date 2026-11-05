import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { ROLE_DEFINITIONS } from "@/lib/auth/roles";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: "Invalid session" }, { status: 401 });
  }

  // Return all tenant-assignable roles.
  // PLATFORM_SUPER_ADMIN is only exposed as assignable if the requesting user is a super admin.
  const roles = Object.values(ROLE_DEFINITIONS).map((role) => ({
    ...role,
    isAssignable: session.user.isSuperAdmin ? true : role.id !== "PLATFORM_SUPER_ADMIN",
  }));

  return NextResponse.json({
    success: true,
    roles,
  });
}
