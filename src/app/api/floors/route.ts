import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";

const createFloorSchema = z.object({
  name: z.string().min(2).max(100),
  code: z.string().min(2).max(50),
  description: z.string().optional(),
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

  // Execute query strictly within tenant context under restricted role qa_app_user
  const floors = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT ff.id, ff.name, ff.code, ff.description, ff.status, ff.created_at,
                COUNT(DISTINCT fd.id)::int AS department_count,
                COUNT(DISTINCT ufa.user_id)::int AS assigned_user_count,
                COALESCE((SELECT array_agg(u.full_name ORDER BY u.full_name) FROM user_floor_assignments a JOIN tenant_memberships m ON m.user_id=a.user_id AND m.tenant_id=a.tenant_id AND m.status='active'
                  JOIN users u ON u.id=a.user_id WHERE a.tenant_id=ff.tenant_id AND a.floor_id=ff.id),'{}') AS people,
                (SELECT count(*)::int FROM qc_inspections i WHERE i.tenant_id=ff.tenant_id AND i.floor_id=ff.id AND i.status IN ('draft','in_progress','submitted','under_review')) AS open_inspections,
                COALESCE(
                  jsonb_agg(
                    DISTINCT jsonb_build_object('id', fd.id, 'name', fd.name, 'code', fd.code, 'description', fd.description)
                  ) FILTER (WHERE fd.id IS NOT NULL), '[]'::jsonb
                ) AS departments
         FROM factory_floors ff
         LEFT JOIN factory_departments fd ON fd.floor_id = ff.id AND fd.tenant_id=ff.tenant_id
         LEFT JOIN user_floor_assignments ufa ON ufa.floor_id = ff.id AND ufa.tenant_id=ff.tenant_id
         WHERE ff.tenant_id = $1
         GROUP BY ff.id, ff.tenant_id, ff.name, ff.code, ff.description, ff.status, ff.created_at
         ORDER BY ff.created_at DESC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, floors });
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

  // Permission check
  if (!hasPermission(session.user.roleId, "company:manage_floors") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createFloorSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { name, code, description } = parsed.data;

  // Insert through tenant-isolated transaction
  const newFloor = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `INSERT INTO factory_floors (tenant_id, name, code, description)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, code, description, status, created_at`,
        [session.user.tenantId, name, code.toUpperCase(), description || null]
      );
      return res.rows[0];
    }
  ).catch((error: {code?:string}) => {
    if (error.code === "23505") return null;
    throw error;
  });
  if (!newFloor) return NextResponse.json({error:"A floor with this code already exists."}, {status:409});
  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "FACTORY_FLOOR_CREATED",
    entityType: "factory_floor",
    entityId: newFloor.id,
    changes: { name, code },
  });

  return NextResponse.json({ success: true, floor: newFloor });
}
