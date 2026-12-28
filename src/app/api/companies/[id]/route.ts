import { NextRequest } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { answer, isId } from "@/lib/api/handler";
import { recordAuditEvent } from "@/lib/audit";
import { platformAdmin } from "@/lib/auth/platform";

const input = z.object({ name: z.string().trim().min(2).max(255), storageMb: z.number().int().min(100).max(10_000_000), active: z.boolean() }).strict();
/** Rename a company, change its photo storage, or switch it off. Switching it off signs its people out; nothing is deleted. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const me = await platformAdmin(req), { id } = await params; if (!me) return answer({ error: "Only the platform administrator can change a company." }, 403);
  const parsed = input.safeParse(await req.json().catch(() => null)); if (!isId(id) || !parsed.success) return answer({ error: "Check the name and storage." }, 400);
  const v = parsed.data; if (!v.active && me.tenantId === id) return answer({ error: "You are working in this company. Switch to another one before turning it off." }, 409);
  const row = (await adminPool.query("UPDATE companies SET name=$2,storage_allocation_mb=$3,status=$4,updated_at=now() WHERE id=$1 RETURNING id", [id, v.name, v.storageMb, v.active ? "active" : "suspended"])).rows[0];
  if (!row) return answer({ error: "Company not found." }, 404);
  if (!v.active) await adminPool.query("DELETE FROM sessions WHERE tenant_id=$1", [id]);
  await recordAuditEvent({ tenantId: id, userId: me.userId, actorRole: me.roleId, action: "COMPANY_UPDATED", entityType: "company", entityId: id, changes: v });
  return answer({ success: true });
}
