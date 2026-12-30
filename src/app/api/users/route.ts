import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext, adminPool } from "@/db";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { recordAuditEvent } from "@/lib/audit";
import { addMember, MemberError } from "@/lib/auth/add-member";
import { hasPermission, ROLE_DEFINITIONS, RoleId, NOT_FOR_PEOPLE } from "@/lib/auth/roles";

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(100),
  phone: z.string().max(50).optional(),
  roleId: z.string(),
  initialPassword: z.string().min(8),
  floorIds: z.array(z.string().uuid()).optional(),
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
  if (!hasPermission(session.user.roleId, "company:manage_users") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  // Execute query within tenant context (RLS protects tenant_memberships and user_floor_assignments)
  const users = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT u.id, u.email, u.full_name, u.phone, u.status AS user_status,
                u.mfa_enabled, u.created_at,
                tm.role_id, tm.status AS membership_status, tm.created_at AS joined_at,
                r.name AS role_name, r.description AS role_description,
                COALESCE(
                  json_agg(
                    json_build_object('id', ff.id, 'name', ff.name, 'code', ff.code)
                  ) FILTER (WHERE ff.id IS NOT NULL), '[]'::json
                ) AS assigned_floors
         FROM tenant_memberships tm
         JOIN users u ON u.id = tm.user_id
         JOIN roles r ON r.id = tm.role_id
         LEFT JOIN user_floor_assignments ufa ON ufa.user_id = u.id AND ufa.tenant_id = tm.tenant_id
         LEFT JOIN factory_floors ff ON ff.id = ufa.floor_id
         WHERE tm.tenant_id = $1
         GROUP BY u.id, u.email, u.full_name, u.phone, u.status, u.mfa_enabled, u.created_at,
                  tm.role_id, tm.status, tm.created_at, r.name, r.description
         ORDER BY tm.created_at ASC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, users });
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
  if (!hasPermission(session.user.roleId, "company:manage_users") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to invite or manage users." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { email, fullName, phone, roleId, initialPassword, floorIds } = parsed.data;

  // PRIVILEGE ESCALATION GUARD: Non-superadmins CANNOT grant PLATFORM_SUPER_ADMIN
  if (roleId === "PLATFORM_SUPER_ADMIN" && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Cannot assign Platform Super Admin role." }, { status: 403 });
  }

  if (!ROLE_DEFINITIONS[roleId as RoleId]) {
    return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
  }
  if (roleId && NOT_FOR_PEOPLE.includes(roleId)) return NextResponse.json({ error: "This role is for connected software, not for people." }, { status: 400 });

  if (roleId === "PRODUCTION_STAFF" && !(await scopeReady(adminPool))) return NextResponse.json({ error: NOT_READY }, { status: 409 });
  const problem = passwordProblem(initialPassword, email);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  const adminClient = await adminPool.connect();
  let createdUser: { id: string; email: string; fullName: string; roleId: string } | null = null;

  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const userId = await addMember(adminClient, session.user.tenantId, { email, fullName, phone, roleId, floorIds, passwordHash: () => hashPassword(initialPassword) }, session.user.isSuperAdmin);

    await adminClient.query("COMMIT;");
    createdUser = { id: userId, email, fullName, roleId };
  } catch (err) {
    try { await adminClient.query("ROLLBACK;"); } catch { /* ignore */ }
    if (err instanceof MemberError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  } finally {
    adminClient.release();
  }

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "USER_PROVISIONED",
    entityType: "user",
    entityId: createdUser.id,
    changes: { email, fullName, roleId, floorCount: floorIds?.length || 0 },
  });

  return NextResponse.json({ success: true, user: createdUser }, { status: 201 });
}
