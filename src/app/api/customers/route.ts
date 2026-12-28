import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const createCustomerSchema = z.object({
  code: z.string().min(2).max(50),
  name: z.string().min(2).max(255),
  contactEmail: z.string().email().optional(),
  phone: z.string().max(50).optional(),
  address: z.string().optional(),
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
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "customers:read")) {
    return NextResponse.json({ error: "Your role cannot view customers." }, { status: 403 });
  }

  const customers = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT c.id, c.code, c.name, c.contact_email, c.phone, c.address, c.status, c.created_at,
                COUNT(po.id)::int AS order_count
         FROM customers c
         LEFT JOIN production_orders po ON po.customer_id = c.id AND po.tenant_id = c.tenant_id
         WHERE c.tenant_id = $1
         GROUP BY c.id, c.code, c.name, c.contact_email, c.phone, c.address, c.status, c.created_at
         ORDER BY c.name ASC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, customers });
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

  if (!hasPermission(session.user.roleId, "customers:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { code, name, contactEmail, phone, address } = parsed.data;

  const newCustomer = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `INSERT INTO customers (tenant_id, code, name, contact_email, phone, address, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')
         RETURNING id, code, name, contact_email, phone, address, status, created_at`,
        [session.user.tenantId, code.toUpperCase(), name, contactEmail || null, phone || null, address || null]
      );
      return res.rows[0];
    }
  ).catch((error: { code?: string; constraint?: string }) => {
    if (error.code === "23505" && error.constraint === "uq_customers_tenant_code") return null;
    throw error;
  });
  if (!newCustomer) {
    return NextResponse.json({ error: "A customer with this code already exists." }, { status: 409 });
  }

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "CUSTOMER_CREATED",
    entityType: "customer",
    entityId: newCustomer.id,
    changes: { code: newCustomer.code, name: newCustomer.name },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, customer: newCustomer }, { status: 201 });
}
