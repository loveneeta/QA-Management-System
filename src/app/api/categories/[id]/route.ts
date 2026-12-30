import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const input = z.object({ name: z.string().trim().min(2).max(100), description: z.string().trim().max(500).optional() }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/** The code stays as it is, because imports and checklists refer to it. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "products:manage")) return reply({ error: "Your role cannot change categories." }, 403);
  const v = input.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !v.success) return reply({ error: "Enter a name of 2 to 100 letters." }, 400);
  const row = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (c) => (await c.query("UPDATE product_categories SET name=$3,description=$4 WHERE tenant_id=$1 AND id=$2 RETURNING id,name,code,description", [tenantId, id, v.data.name, v.data.description || null])).rows[0]);
  if (!row) return reply({ error: "Category not found." }, 404);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "PRODUCT_CATEGORY_UPDATED", entityType: "product_category", entityId: id, changes: v.data });
  return reply({ success: true, category: row });
}
