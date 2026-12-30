import { adminPool } from "@/db";
import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { NOT_FOR_PEOPLE, ROLE_DEFINITIONS } from "@/lib/auth/roles";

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
  const stored = new Set((await adminPool.query("SELECT id FROM roles")).rows.map((r) => r.id));
  const roles = Object.values(ROLE_DEFINITIONS).map((role) => ({
    ...role,
    isAssignable: stored.has(role.id) && !NOT_FOR_PEOPLE.includes(role.id) && (session.user.isSuperAdmin || role.id !== "PLATFORM_SUPER_ADMIN"),
  }));

  return NextResponse.json({
    success: true,
    roles,
  });
}
