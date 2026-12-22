import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const createProductSchema = z.object({
  sku: z.string().min(2).max(100),
  name: z.string().min(2).max(255),
  categoryId: z.string().uuid().optional(),
  description: z.string().optional(),
  material: z.string().max(100).optional(),
  finish: z.string().max(100).optional(),
  lengthMm: z.number().int().positive().optional(),
  widthMm: z.number().int().positive().optional(),
  heightMm: z.number().int().positive().optional(),
  toleranceMm: z.number().positive().optional(),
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

  const products = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT p.id, p.sku, p.name, p.description, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.tolerance_mm, p.status, p.created_at,
                pc.id AS category_id, pc.name AS category_name, pc.code AS category_code,
                COUNT(DISTINCT pd.id)::int AS drawing_count,
                COALESCE(
                  jsonb_agg(
                    DISTINCT jsonb_build_object(
                      'id', pd.id,
                      'drawingNumber', pd.drawing_number,
                      'title', pd.title,
                      'version', pd.version,
                      'isCurrent', pd.is_current,
                      'sha256Checksum', pd.sha256_checksum,
                      'fileUrl', pd.file_url
                    )
                  ) FILTER (WHERE pd.id IS NOT NULL AND pd.is_current = true), '[]'::jsonb
                ) AS current_drawings
         FROM products p
         LEFT JOIN product_categories pc ON pc.id = p.category_id AND pc.tenant_id = p.tenant_id
         LEFT JOIN product_drawings pd ON pd.product_id = p.id AND pd.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1
         GROUP BY p.id, p.sku, p.name, p.description, p.material, p.finish,
                  p.length_mm, p.width_mm, p.height_mm, p.tolerance_mm, p.status, p.created_at,
                  pc.id, pc.name, pc.code
         ORDER BY p.created_at DESC`,
        [session.user.tenantId]
      );
      return res.rows;
    }
  );

  return NextResponse.json({ success: true, products });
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
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to create products." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  // Insert product within tenant context
  const newProduct = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // If categoryId is specified, verify it belongs to this tenant
      if (data.categoryId) {
        const catCheck = await client.query(
          "SELECT id FROM product_categories WHERE id = $1 AND tenant_id = $2",
          [data.categoryId, session.user.tenantId]
        );
        if (catCheck.rows.length === 0) {
          throw new Error("Specified category does not exist in this tenant.");
        }
      }

      const res = await client.query(
        `INSERT INTO products (
           tenant_id, category_id, sku, name, description, material, finish,
           length_mm, width_mm, height_mm, tolerance_mm, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active')
         RETURNING id, sku, name, description, material, finish, length_mm, width_mm, height_mm, tolerance_mm, status, created_at`,
        [
          session.user.tenantId,
          data.categoryId || null,
          data.sku.toUpperCase(),
          data.name,
          data.description || null,
          data.material || null,
          data.finish || null,
          data.lengthMm || null,
          data.widthMm || null,
          data.heightMm || null,
          data.toleranceMm ?? null,
        ]
      );
      return res.rows[0];
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "PRODUCT_CREATED",
    entityType: "product",
    entityId: newProduct.id,
    changes: { sku: newProduct.sku, name: newProduct.name, toleranceMm: newProduct.tolerance_mm },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, product: newProduct }, { status: 201 });
}
