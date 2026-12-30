import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";

const createDepartmentSchema = z.object({
  floorId: z.string().uuid().optional(),
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(50),
  description: z.string().max(500).optional(),
});

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const floorId = searchParams.get("floorId");

  const departments = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT fd.id, fd.name, fd.code, fd.description, fd.status, fd.created_at,
               ff.id AS floor_id, ff.name AS floor_name, ff.code AS floor_code
        FROM factory_departments fd
        LEFT JOIN factory_floors ff ON ff.id = fd.floor_id
        WHERE fd.tenant_id = $1
      `;
      const params: unknown[] = [session.user.tenantId];

      if (floorId) {
        query += ` AND fd.floor_id = $2`;
        params.push(floorId);
      }

      query += ` ORDER BY fd.created_at DESC`;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, departments });
}

export async function POST(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "company:manage_departments") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createDepartmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { floorId, name, code, description } = parsed.data;

  // Verify floor belongs to same tenant if floorId is provided
  const newDept = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      if (floorId) {
        const floorCheck = await client.query(
          `SELECT id FROM factory_floors WHERE id = $1 AND tenant_id = $2`,
          [floorId, session.user.tenantId]
        );
        if (floorCheck.rows.length === 0) {
          return null;
        }
      }

      const res = await client.query(
        `INSERT INTO factory_departments (tenant_id, floor_id, name, code, description)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, code, description, status, created_at`,
        [session.user.tenantId, floorId || null, name, code.toUpperCase(), description || null]
      );
      return res.rows[0];
    }
  ).catch((error: {code?:string}) => {
    if (error.code === "23505") return null;
    throw error;
  });
  if (!newDept) return NextResponse.json({error:"Choose a valid floor and a unique department code."}, {status:409});
  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "FACTORY_DEPARTMENT_CREATED",
    entityType: "factory_department",
    entityId: newDept.id,
    changes: { name, code, floorId },
  });

  return NextResponse.json({ success: true, department: newDept }, { status: 201 });
}
