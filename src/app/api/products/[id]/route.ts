import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const updateProductSchema = z.object({
  name: z.string().min(2).max(255).optional(),
  categoryId: z.string().uuid().nullable().optional(),
  description: z.string().nullable().optional(),
  constructionSpecs: z.string().trim().max(5000).nullable().optional(),
  material: z.string().max(100).nullable().optional(),
  finish: z.string().max(100).nullable().optional(),
  lengthMm: z.number().int().positive().nullable().optional(),
  widthMm: z.number().int().positive().nullable().optional(),
  heightMm: z.number().int().positive().nullable().optional(),
  weightKg: z.number().finite().positive().max(9999999).nullable().optional(),
  toleranceMm: z.number().finite().positive().nullable().optional(),
  status: z.enum(["active", "inactive", "archived"]).optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: productId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "products:read")) {
    return NextResponse.json({ error: "Your role cannot view products." }, { status: 403 });
  }

  const product = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT p.id, p.sku, p.name, p.description, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.weight_kg, p.tolerance_mm, p.status, p.created_at, p.updated_at, to_jsonb(p)->>'construction_specs' AS construction_specs,
                pc.id AS category_id, pc.name AS category_name, pc.code AS category_code,
                COALESCE(
                  json_agg(
                    json_build_object(
                      'id', pd.id,
                      'drawingNumber', pd.drawing_number,
                      'title', pd.title,
                      'version', pd.version,
                      'fileUrl', pd.file_url,
                      'fileName', pd.file_name,
                      'fileSizeBytes', pd.file_size_bytes,
                      'mimeType', pd.mime_type,
                      'sha256Checksum', pd.sha256_checksum,
                      'isCurrent', pd.is_current,
                      'createdAt', pd.created_at
                    ) ORDER BY pd.created_at DESC
                  ) FILTER (WHERE pd.id IS NOT NULL), '[]'::json
                ) AS drawings
         FROM products p
         LEFT JOIN product_categories pc ON pc.id = p.category_id AND pc.tenant_id = p.tenant_id
         LEFT JOIN product_drawings pd ON pd.product_id = p.id AND pd.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1 AND p.id = $2
         GROUP BY p.id, to_jsonb(p), p.sku, p.name, p.description, p.material, p.finish,
                  p.length_mm, p.width_mm, p.height_mm, p.weight_kg, p.tolerance_mm, p.status, p.created_at, p.updated_at,
                  pc.id, pc.name, pc.code`,
        [session.user.tenantId, productId]
      );
      return res.rows[0] || null;
    }
  );

  if (!product) {
    return NextResponse.json({ error: "Product not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ success: true, product });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: productId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "products:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to update product." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const data = parsed.data;

  const updatedProduct = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // Verify product exists in tenant
      const check = await client.query(
        "SELECT id, sku FROM products WHERE id = $1 AND tenant_id = $2",
        [productId, session.user.tenantId]
      );
      if (check.rows.length === 0) {
        throw new Error("Product not found in this company.");
      }

      if (data.categoryId) {
        const catCheck = await client.query(
          "SELECT id FROM product_categories WHERE id = $1 AND tenant_id = $2",
          [data.categoryId, session.user.tenantId]
        );
        if (catCheck.rows.length === 0) {
          throw new Error("Specified category does not belong to this tenant.");
        }
      }

      if (data.constructionSpecs !== undefined) {
        if (await scopeReady(client)) await client.query("UPDATE products SET construction_specs=$3 WHERE tenant_id=$1 AND id=$2", [session.user.tenantId, productId, data.constructionSpecs || null]);
        else if (data.constructionSpecs) return { notReady: true };
      }
      const res = await client.query(
        `UPDATE products
         SET 
           name = COALESCE($1, name),
           category_id = CASE WHEN $22::boolean THEN $2::uuid ELSE category_id END,
           description = CASE WHEN $19::boolean THEN $3 ELSE description END,
           material = CASE WHEN $20::boolean THEN $4 ELSE material END,
           finish = CASE WHEN $21::boolean THEN $5 ELSE finish END,
           length_mm = CASE WHEN $14::boolean THEN $6 ELSE length_mm END,
           width_mm = CASE WHEN $15::boolean THEN $7 ELSE width_mm END,
           height_mm = CASE WHEN $16::boolean THEN $8 ELSE height_mm END,
           tolerance_mm = CASE WHEN $17::boolean THEN $9 ELSE tolerance_mm END,
           weight_kg = CASE WHEN $18::boolean THEN $13 ELSE weight_kg END,
           status = COALESCE($10, status),
           updated_at = NOW()
         WHERE id = $11 AND tenant_id = $12
         RETURNING id, sku, name, description, material, finish, length_mm, width_mm, height_mm, tolerance_mm, weight_kg, status, updated_at`,
        [
          data.name || null,
          data.categoryId || null,
          data.description || null,
          data.material || null,
          data.finish || null,
          data.lengthMm ?? null,
          data.widthMm ?? null,
          data.heightMm ?? null,
          data.toleranceMm ?? null,
          data.status || null,
          productId,
          session.user.tenantId,
          data.weightKg ?? null,
          data.lengthMm !== undefined,
          data.widthMm !== undefined,
          data.heightMm !== undefined,
          data.toleranceMm !== undefined,
          data.weightKg !== undefined,
          data.description !== undefined,
          data.material !== undefined,
          data.finish !== undefined,
          data.categoryId !== undefined,
        ]
      );
      return res.rows[0];
    }
  );

  if (updatedProduct?.notReady) return NextResponse.json({ error: `Construction details: ${NOT_READY}` }, { status: 409 });
  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "PRODUCT_UPDATED",
    entityType: "product",
    entityId: productId,
    changes: data,
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, product: updatedProduct });
}
