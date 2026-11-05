import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const createCategorySchema = z.object({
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

  const categories = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pc.id, pc.name, pc.code, pc.description, pc.created_at,
                COUNT(p.id)::int AS product_count
         FROM product_categories pc
         LEFT JOIN products p ON p.category_id = pc.id AND p.tenant_id = pc.tenant_id
         WHERE pc.tenant_id = $1
         GROUP BY pc.id, pc.name, pc.code, pc.description, pc.created_at
         ORDER BY pc.name ASC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, categories });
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

  if (!hasPermission(session.user.roleId, "products:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to manage product catalog." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createCategorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { name, code, description } = parsed.data;

  const newCategory = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `INSERT INTO product_categories (tenant_id, name, code, description)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, code, description, created_at`,
        [session.user.tenantId, name, code.toUpperCase(), description || null]
      );
      return res.rows[0];
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "PRODUCT_CATEGORY_CREATED",
    entityType: "product_category",
    entityId: newCategory.id,
    changes: { code: newCategory.code, name: newCategory.name },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, category: newCategory }, { status: 201 });
}
