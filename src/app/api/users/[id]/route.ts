import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { adminPool, withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission, ROLE_DEFINITIONS, RoleId, NOT_FOR_PEOPLE } from "@/lib/auth/roles";

const updateUserSchema = z.object({
  roleId: z.string().optional(),
  status: z.enum(["active", "suspended", "inactive"]).optional(),
  floorIds: z.array(z.string().uuid()).optional(),
  fullName: z.string().min(2).max(100).optional(),
  phone: z.string().max(50).optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: targetUserId } = await params;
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

  const user = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT u.id, u.email, u.full_name, u.phone, u.status AS user_status,
                u.mfa_enabled, u.created_at,
                tm.role_id, tm.status AS membership_status,
                r.name AS role_name,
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
         WHERE tm.tenant_id = $1 AND u.id = $2
         GROUP BY u.id, u.email, u.full_name, u.phone, u.status, u.mfa_enabled, u.created_at,
                  tm.role_id, tm.status, r.name`,
        [session.user.tenantId, targetUserId]
      );
      return res.rows[0] || null;
    }
  );

  if (!user) {
    return NextResponse.json({ error: "User not found in this company." }, { status: 404 });
  }

  return NextResponse.json({ success: true, user });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: targetUserId } = await params;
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
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  // Privilege escalation check
  if (data.roleId === "PLATFORM_SUPER_ADMIN" && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Cannot assign Platform Super Admin role." }, { status: 403 });
  }

  if (data.roleId && !ROLE_DEFINITIONS[data.roleId as RoleId]) {
    return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
  }
  if (data.roleId === "PRODUCTION_STAFF" && !(await scopeReady(adminPool))) return NextResponse.json({ error: NOT_READY }, { status: 409 });
  if (data.roleId && NOT_FOR_PEOPLE.includes(data.roleId)) return NextResponse.json({ error: "This role is for connected software, not for people." }, { status: 400 });

  const adminClient = await adminPool.connect();

  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // Verify user belongs to this tenant
    const memCheck = await adminClient.query(
      `SELECT id, role_id, status FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE`,
      [session.user.tenantId, targetUserId]
    );

    if (memCheck.rows.length === 0) {
      await adminClient.query("ROLLBACK;");
      return NextResponse.json({ error: "User is not a member of this company." }, { status: 404 });
    }
    if ((!session.user.isSuperAdmin && memCheck.rows[0].role_id === "PLATFORM_SUPER_ADMIN") ||
        (targetUserId === session.user.userId && ((data.roleId && data.roleId !== memCheck.rows[0].role_id) || data.status && data.status !== "active"))) {
      await adminClient.query("ROLLBACK;");
      return NextResponse.json({ error: "This account cannot be changed in that way." }, { status: 403 });
    }
    if (data.floorIds?.length) {
      const valid = await adminClient.query(
        "SELECT id FROM factory_floors WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND status='active'",
        [session.user.tenantId, [...new Set(data.floorIds)]]
      );
      if (valid.rowCount !== new Set(data.floorIds).size) {
        await adminClient.query("ROLLBACK;");
        return NextResponse.json({ error: "Choose active floors in this company." }, { status: 400 });
      }
    }

    // Company administrators cannot change a shared identity.
    if (data.fullName !== undefined || data.phone !== undefined) {
      const shared = await adminClient.query(
        "SELECT 1 FROM tenant_memberships WHERE user_id=$1 AND tenant_id<>$2 LIMIT 1",
        [targetUserId, session.user.tenantId]
      );
      if (shared.rowCount && !session.user.isSuperAdmin) {
        await adminClient.query("ROLLBACK;");
        return NextResponse.json({ error: "Shared account details must be managed by the account owner." }, { status: 403 });
      }
      await adminClient.query(
        `UPDATE users SET 
           full_name = COALESCE($1, full_name),
           phone = CASE WHEN $4::boolean THEN $2 ELSE phone END,
           updated_at = NOW()
         WHERE id = $3`,
        [data.fullName || null, data.phone || null, targetUserId, data.phone !== undefined]
      );
    }

    // Update membership role or status
    if (data.roleId || data.status) {
      await adminClient.query(
        `UPDATE tenant_memberships SET
           role_id = COALESCE($1, role_id),
           status = COALESCE($2, status),
           updated_at = NOW()
         WHERE tenant_id = $3 AND user_id = $4`,
        [data.roleId || null, data.status || null, session.user.tenantId, targetUserId]
      );
    }

    // A membership change affects only this company.
    if (data.status === "suspended" || data.status === "inactive") {
      await adminClient.query(
        "DELETE FROM sessions WHERE user_id=$1 AND tenant_id=$2",
        [targetUserId, session.user.tenantId]
      );
    }

    // Update floor assignments if provided
    if (data.floorIds !== undefined) {
      // Clear existing floor assignments for this user in this tenant
      await adminClient.query(
        `DELETE FROM user_floor_assignments WHERE tenant_id = $1 AND user_id = $2`,
        [session.user.tenantId, targetUserId]
      );

      // Re-insert new floor assignments
      for (const floorId of data.floorIds) {
        await adminClient.query(
          `INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id)
           VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING`,
          [session.user.tenantId, targetUserId, floorId]
        );
      }
    }

    await adminClient.query("COMMIT;");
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
    action: "USER_UPDATED",
    entityType: "user",
    entityId: targetUserId,
    changes: data,
  });

  return NextResponse.json({ success: true, message: "User updated successfully." });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: targetUserId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "company:manage_users") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  // Prevent self-removal
  if (targetUserId === session.user.userId) {
    return NextResponse.json({ error: "Cannot remove your own administrative account." }, { status: 400 });
  }

  const adminClient = await adminPool.connect();
  try {
    await adminClient.query("BEGIN;");
    await adminClient.query("SELECT set_config('app.is_super_admin', 'true', true);");

    // Soft-deactivate membership
    const res = await adminClient.query(
      `UPDATE tenant_memberships SET status = 'inactive', updated_at = NOW()
       WHERE tenant_id = $1 AND user_id = $2 AND ($3::boolean OR role_id <> 'PLATFORM_SUPER_ADMIN')
       RETURNING id`,
      [session.user.tenantId, targetUserId, session.user.isSuperAdmin]
    );

    if (res.rows.length === 0) {
      await adminClient.query("ROLLBACK;");
      return NextResponse.json({ error: "User is not a member of this company." }, { status: 404 });
    }

    await adminClient.query("DELETE FROM sessions WHERE user_id=$1 AND tenant_id=$2", [targetUserId, session.user.tenantId]);

    await adminClient.query("COMMIT;");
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
    action: "USER_MEMBERSHIP_DEACTIVATED",
    entityType: "user",
    entityId: targetUserId,
  });

  return NextResponse.json({ success: true, message: "User removed from company successfully." });
}
