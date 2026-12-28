import { NextRequest, NextResponse } from "next/server";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { readPage } from "@/lib/paging";

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** Who did what and when. Read only: the database refuses changes to these rows. */
export async function GET(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "audit:read_tenant")) return reply({ error: "Your role cannot read the activity log." }, 403);
  const p = req.nextUrl.searchParams, { q, like, limit, offset } = readPage(p);
  const rows = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => (await client.query(
    `SELECT a.id,a.action,a.entity_type,a.entity_id,a.changes,a.created_at,a.actor_role,u.full_name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
     WHERE a.tenant_id=$1 AND ($2='' OR concat_ws(' ',replace(a.action,'_',' '),u.full_name,a.changes::text) ILIKE $3 ESCAPE '\\') AND ($4::date IS NULL OR a.created_at>=$4::date) AND ($5::date IS NULL OR a.created_at<$5::date+1)
     ORDER BY a.created_at DESC,a.id LIMIT ${limit + 1} OFFSET ${offset}`, [tenantId, q, like, day(p.get("from")), day(p.get("to"))])).rows);
  return reply({ entries: rows.slice(0, limit), hasMore: rows.length > limit });
}
