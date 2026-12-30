import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { notify } from "@/lib/complaints/notify";
import { complaintActions } from "@/lib/complaints/status";

const input = z.object({ id: z.string().uuid(), comment: z.string().trim().min(1).max(2000) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** A question or answer that everyone on the complaint can read. */
export async function POST(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin, fullName } = session.user;
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Write a message first." }, 400);
  const { id, comment } = parsed.data;
  const saved = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    const c = (await client.query("SELECT id,title,status,owner_id,reporter_id FROM quality_cases WHERE tenant_id=$1 AND id=$2 AND kind='complaint'", [tenantId, id])).rows[0];
    if (!c || !complaintActions({ roleId, userId }, c).includes("comment")) return false;
    const event = (await client.query("INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,'comment',$4) RETURNING id", [tenantId, id, userId, JSON.stringify({ comment, shared: true })])).rows[0];
    const text = `${fullName} wrote on "${c.title}": ${comment.slice(0, 120)}`;
    // Before anyone is in charge, questions go to the managers who review it.
    await notify(client, tenantId, c, userId, { owner: text, reporter: text, ...(c.owner_id ? {} : { managers: text }) }, `complaint:${id}:comment:${event.id}`);
    return true;
  });
  return saved ? reply({ success: true }, 201) : reply({ error: "Complaint not found." }, 404);
}
