import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";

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
        `SELECT id, name, code, description, status, created_at
         FROM factory_floors
         ORDER BY created_at DESC`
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

  // Only COMPANY_ADMIN, QA_MANAGER or PLATFORM_SUPER_ADMIN can create floors
  if (!["COMPANY_ADMIN", "QA_MANAGER", "PLATFORM_SUPER_ADMIN"].includes(session.user.roleId)) {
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
  );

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
