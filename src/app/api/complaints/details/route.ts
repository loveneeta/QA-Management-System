import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { COMPLAINT_MANAGERS } from "@/lib/complaints/status";
import { STANDARD_DEFECTS } from "@/lib/quality/defect-catalog";

const input = z.object({ id: z.string().uuid(), title: z.string().trim().min(3).max(200), description: z.string().trim().min(3).max(5000), defectCode: z.string().trim().min(1).max(50) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Corrects what a report says. The reporter may until someone accepts it; a manager may until it is closed. */
export async function PATCH(req: NextRequest) {
  const session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user, v = input.safeParse(await req.json().catch(() => null));
  if (!v.success) return reply({ error: "Enter a title, a description and the kind of problem." }, 400);
  const d = v.data;
  const result = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (c) => {
    const old = (await c.query("SELECT title,description,defect_code,status,reporter_id FROM quality_cases WHERE tenant_id=$1 AND id=$2 AND kind='complaint' FOR UPDATE", [tenantId, d.id])).rows[0];
    const manager = COMPLAINT_MANAGERS.includes(roleId);
    if (!old || (!manager && old.reporter_id !== userId)) return { error: "Complaint not found.", status: 404 };
    if (old.status === "closed" || (!manager && !["new", "open", "reopened"].includes(old.status))) return { error: manager ? "Reopen this complaint before changing it." : "This complaint was already accepted. Write a message instead.", status: 409 };
    if (d.defectCode !== old.defect_code && !STANDARD_DEFECTS.some((x) => x.code === d.defectCode) && !(await c.query("SELECT 1 FROM quality_defect_taxonomy WHERE tenant_id=$1 AND code=$2 AND active", [tenantId, d.defectCode])).rowCount) return { error: "Choose a kind of problem from the list.", status: 400 };
    await c.query("UPDATE quality_cases SET title=$3,description=$4,defect_code=$5,updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, d.id, d.title, d.description, d.defectCode]);
    await c.query("INSERT INTO quality_case_events(tenant_id,case_id,actor_id,action,details) VALUES($1,$2,$3,'details_changed',$4)", [tenantId, d.id, userId, JSON.stringify({ shared: true, note: old.description !== d.description ? `Before: ${old.description}` : `Before: ${old.title}`, before: { title: old.title, description: old.description, defectCode: old.defect_code } })]);
    return null;
  });
  return result ? reply({ error: result.error }, result.status) : reply({ success: true });
}
