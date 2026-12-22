import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z.string().trim().min(2).max(50),
  description: z.string().trim().max(500).optional(),
  floorId: z.string().uuid().optional(),
});

export async function updateFactoryRecord(req: NextRequest, id: string, kind: "floor" | "department") {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await getSession(token) : null;
  if (!session?.user.tenantId) return NextResponse.json({ error: "Active company context required." }, { status: 401 });
  const u = session.user;
  const permission = kind === "floor" ? "company:manage_floors" : "company:manage_departments";
  if (!u.isSuperAdmin && !hasPermission(u.roleId, permission)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid record." }, { status: 400 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid name and code." }, { status: 400 });
  const b = parsed.data;
  try {
    const result = await withTenantContext({ tenantId: u.tenantId!, userId: u.userId, isSuperAdmin: u.isSuperAdmin }, async c => {
      if (kind === "department" && (!b.floorId || !(await c.query(
        "SELECT id FROM factory_floors WHERE tenant_id=$1 AND id=$2 AND status='active'", [u.tenantId, b.floorId]
      )).rowCount)) return { invalidFloor: true };
      const r = kind === "floor"
        ? await c.query("UPDATE factory_floors SET name=$3,code=$4,description=$5 WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [u.tenantId,id,b.name,b.code.toUpperCase(),b.description || null])
        : await c.query("UPDATE factory_departments SET name=$3,code=$4,description=$5,floor_id=$6 WHERE tenant_id=$1 AND id=$2 RETURNING *",
          [u.tenantId,id,b.name,b.code.toUpperCase(),b.description || null,b.floorId]);
      return { row: r.rows[0] };
    });
    if (result.invalidFloor) return NextResponse.json({ error: "Choose an active floor in this company." }, { status: 400 });
    if (!result.row) return NextResponse.json({ error: "Record not found." }, { status: 404 });
    await recordAuditEvent({ tenantId:u.tenantId!, userId:u.userId, actorRole:u.roleId,
      action:kind === "floor" ? "FACTORY_FLOOR_UPDATED" : "FACTORY_DEPARTMENT_UPDATED",
      entityType:"factory_"+kind, entityId:id, changes:b });
    return NextResponse.json({ success: true, record: result.row });
  } catch (e) {
    if ((e as {code?:string}).code === "23505") return NextResponse.json({ error: "This code already exists." }, { status: 409 });
    console.error("Factory update failed", e);
    return NextResponse.json({ error: "Could not update record." }, { status: 500 });
  }
}
