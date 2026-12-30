import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { appPool } from "@/db";
import { rateLimiter, RATE_LIMIT_TIERS } from "@/lib/security/rateLimiter";
import { runReadinessChecks } from "@/lib/security/readiness";

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allowedRoles = ["COMPANY_ADMIN", "PLATFORM_SUPER_ADMIN", "QA_MANAGER"];
  if (!allowedRoles.includes(session.user.roleId) && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions for security dashboard" }, { status: 403 });
  }

  const { checkedAt, dbLatencyMs, checks } = await runReadinessChecks({ tenantId: session.user.tenantId });
  const passedCount = checks.filter((c) => c.status === "passed").length;

  return NextResponse.json({
    // Rounded down, so 100% always means every check passed.
    readinessScore: Math.floor((passedCount / checks.length) * 100),
    status: passedCount === checks.length ? "READY_FOR_PRODUCTION" : "NEEDS_REVIEW",
    dbLatencyMs,
    checklist: checks,
    rateLimiting: { stats: rateLimiter.getStats(), tiers: RATE_LIMIT_TIERS },
    pool: { total: appPool.totalCount, idle: appPool.idleCount, waiting: appPool.waitingCount },
    timestamp: checkedAt,
  });
}
