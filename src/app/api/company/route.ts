import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { recordAuditEvent } from "@/lib/audit";
import { hasPermission } from "@/lib/auth/roles";

const updateCompanySchema = z.object({
  name: z.string().min(2).max(255).optional(),
  watermarkText: z.string().min(2).max(100).optional(),
  address: z.string().max(500).optional(),
  phone: z.string().max(50).optional(),
  email: z.union([z.string().email(), z.literal("")]).optional(),
  logoUrl: z.string().url().or(z.string().startsWith("/")).optional(),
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

  const company = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT c.id, c.code, c.name, c.domain, c.logo_url, c.watermark_text,
                c.address, c.phone, c.email, c.storage_allocation_mb, c.status, c.created_at,
                (SELECT COUNT(*)::int FROM tenant_memberships tm WHERE tm.tenant_id = c.id AND tm.status = 'active') AS member_count,
                (SELECT coalesce(sum(e.file_size_bytes),0)::float FROM qc_evidence e WHERE e.tenant_id = c.id) AS storage_used_bytes,
                (SELECT COUNT(*)::int FROM factory_floors ff WHERE ff.tenant_id = c.id) AS floor_count,
                (SELECT COUNT(*)::int FROM factory_departments fd WHERE fd.tenant_id = c.id) AS department_count
         FROM companies c
         WHERE c.id = $1`,
        [session.user.tenantId]
      );
      return res.rows[0] || null;
    }
  );

  if (!company) {
    return NextResponse.json({ error: "Company not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ success: true, company });
}

export async function PATCH(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // Permission check: Must have company:manage_settings
  if (!hasPermission(session.user.roleId, "company:manage_settings") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to update company settings." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateCompanySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  const updatedCompany = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `UPDATE companies
         SET 
           name = COALESCE($1, name),
           watermark_text = COALESCE($2, watermark_text),
           address = CASE WHEN $3::text IS NULL THEN address ELSE NULLIF($3,'') END,
           phone = CASE WHEN $4::text IS NULL THEN phone ELSE NULLIF($4,'') END,
           email = CASE WHEN $5::text IS NULL THEN email ELSE NULLIF($5,'') END,
           logo_url = COALESCE($6, logo_url),
           updated_at = NOW()
         WHERE id = $7
         RETURNING id, code, name, domain, logo_url, watermark_text, address, phone, email, storage_allocation_mb, status, updated_at`,
        [
          data.name || null,
          data.watermarkText || null,
          data.address ?? null,
          data.phone ?? null,
          data.email ?? null,
          data.logoUrl || null,
          session.user.tenantId,
        ]
      );
      return res.rows[0];
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "COMPANY_PROFILE_UPDATED",
    entityType: "company",
    entityId: session.user.tenantId,
    changes: data,
  });

  return NextResponse.json({ success: true, company: updatedCompany });
}
