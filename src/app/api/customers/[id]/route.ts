import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";

const blank = (s: z.ZodString) => z.union([s, z.literal("")]).nullable().optional();
const input = z.object({ name: z.string().trim().min(2).max(255), contactEmail: blank(z.string().email()), phone: blank(z.string().max(50)), address: blank(z.string().max(1000)), status: z.enum(["active", "inactive"]) }).strict();
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return reply({ error: "Unauthorized" }, 401);
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "customers:manage")) return reply({ error: "Your role cannot change customers." }, 403);
  const v = input.safeParse(await req.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success || !v.success) return reply({ error: "Check the name and email address." }, 400);
  const d = v.data;
  const row = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => (await client.query(
    "UPDATE customers SET name=$3,contact_email=nullif($4,''),phone=nullif($5,''),address=nullif($6,''),status=$7 WHERE tenant_id=$1 AND id=$2 RETURNING id,code,name,contact_email,phone,address,status",
    [tenantId, id, d.name, d.contactEmail || "", d.phone || "", d.address || "", d.status])).rows[0]);
  if (!row) return reply({ error: "Customer not found." }, 404);
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "CUSTOMER_UPDATED", entityType: "customer", entityId: id, changes: d });
  return reply({ success: true, customer: row });
}
