import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { acceptancePlan } from "@/lib/qc/acceptance";
import { acceptanceReady, acceptanceState } from "@/lib/qc/acceptance-db";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Whether this order line can be accepted on a sample now, and what that sample would be. */
export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !["qc:create", "qc:read_all", "qc:read_assigned"].some((p) => hasPermission(roleId, p))) return reply({ error: "Forbidden" }, 403);
  const id = z.string().uuid().safeParse(req.nextUrl.searchParams.get("orderItemId"));
  if (!id.success) return reply({ error: "Choose an order line." }, 400);
  return reply(await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    if (!(await acceptanceReady(client))) return { ready: false };
    const state = await acceptanceState(client, tenantId, id.data);
    return { ready: true, ...state, plans: state.levels.map((level) => acceptancePlan(state.lotSize, level)) };
  }));
}
