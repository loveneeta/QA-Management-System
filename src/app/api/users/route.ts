import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext, adminPool } from "@/db";
import { hashPassword } from "@/lib/auth/password";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission, ROLE_DEFINITIONS, RoleId } from "@/lib/auth/roles";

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

  const passwordHash = await hashPassword(initialPassword);

  const adminClient = await adminPool.connect();
  let createdUser: { id: string; email: string; fullName: string; roleId: string } | null = null;

  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");
    if (floorIds?.length) {
      const valid = await adminClient.query(
        "SELECT id FROM factory_floors WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND status='active'",
        [session.user.tenantId, [...new Set(floorIds)]]
      );
      if (valid.rowCount !== new Set(floorIds).size) {
        await adminClient.query("ROLLBACK;");
        return NextResponse.json({ error: "Choose active floors in this company." }, { status: 400 });
      }
    }

    // Check if user already exists
    let userId: string;
    const existingUser = await adminClient.query(
      `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`,
      [email]
    );

    if (existingUser.rows.length > 0) {
      userId = existingUser.rows[0].id;
    } else {
      // Create user
      const userRes = await adminClient.query(
        `INSERT INTO users (email, password_hash, full_name, phone, status)
         VALUES (LOWER($1), $2, $3, $4, 'active')
         RETURNING id`,
        [email, passwordHash, fullName, phone || null]
      );
      userId = userRes.rows[0].id;
    }

    // Check existing membership in this company
    const existingMem = await adminClient.query(
      `SELECT id, status FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2`,
      [session.user.tenantId, userId]
    );

    if (existingMem.rows.length > 0) {
      if (existingMem.rows[0].status === "active") {
        await adminClient.query("ROLLBACK;");
        return NextResponse.json({ error: "User is already an active member of this company." }, { status: 409 });
      } else {
        // Reactivate membership
        await adminClient.query(
          `UPDATE tenant_memberships SET role_id = $1, status = 'active', updated_at = NOW()
           WHERE tenant_id = $2 AND user_id = $3`,
          [roleId, session.user.tenantId, userId]
        );
      }
    } else {
      // Create membership
      await adminClient.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES ($1, $2, $3, 'active')`,
        [session.user.tenantId, userId, roleId]
      );
    }

    // Assign factory floors if provided
    if (floorIds && floorIds.length > 0) {
      for (const floorId of floorIds) {
        await adminClient.query(
          `INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id, user_id, floor_id) DO NOTHING`,
          [session.user.tenantId, userId, floorId]
        );
      }
    }

    await adminClient.query("COMMIT;");
    createdUser = { id: userId, email, fullName, roleId };
  } catch (err) {
    try { await adminClient.query("ROLLBACK;"); } catch { /* ignore */ }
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
