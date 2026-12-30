import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { loadLineProcess } from "@/lib/qc/line-process-db";

const input = z.object({ reason: z.string().trim().min(5).max(1000) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** Drops an inspection that was started by mistake. The record and its photos stay, marked as cancelled. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!z.string().uuid().safeParse(id).success) return reply({ error: "Invalid inspection." }, 400);
  const all = isSuperAdmin || hasPermission(roleId, "qc:update_all");
  if (!all && !hasPermission(roleId, "qc:update_assigned")) return reply({ error: "Your role cannot discard inspections." }, 403);
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Say why this inspection is not needed." }, 400);
  const result = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    const i = (await client.query("SELECT id,inspection_number,stage,status,inspector_id,order_item_id FROM qc_inspections WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [tenantId, id])).rows[0];
    if (!i) return { error: "Inspection not found.", status: 404 };
    if (!all && i.inspector_id !== userId) return { error: "Only the inspector or a QA manager can discard this inspection.", status: 403 };
    if (!["draft", "assigned", "in_progress"].includes(i.status)) return { error: "This inspection was already submitted, so it cannot be discarded.", status: 409 };
    await client.query("UPDATE qc_inspections SET status='cancelled',notes=concat_ws(E'\\n',notes,$3::text),updated_at=now() WHERE tenant_id=$1 AND id=$2", [tenantId, id, `Discarded: ${parsed.data.reason}`]);
    // Starting a repeat inline puts production on hold. Dropping it must release the line again.
    if (i.stage === "inline" && (await loadLineProcess(client, tenantId, i.order_item_id)).inline.status === "passed")
      await client.query("UPDATE production_order_items SET status='in_production' WHERE tenant_id=$1 AND id=$2 AND status='pending_inline_qc'", [tenantId, i.order_item_id]);
    return { number: i.inspection_number as string };
  });
  if (!("number" in result)) return reply({ error: result.error }, result.status);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "INSPECTION_DISCARDED", entityType: "qc_inspection", entityId: id, changes: { inspectionNumber: result.number, reason: parsed.data.reason } });
  return reply({ success: true });
}
