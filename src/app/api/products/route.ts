import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { readPage, uuidOrNull } from "@/lib/paging";

const createProductSchema = z.object({
  sku: z.string().min(2).max(100),
  name: z.string().min(2).max(255),
  categoryId: z.string().uuid().optional(),
  description: z.string().optional(),
  constructionSpecs: z.string().trim().max(5000).optional(),
  material: z.string().max(100).optional(),
  finish: z.string().max(100).optional(),
  lengthMm: z.number().int().positive().optional(),
  widthMm: z.number().int().positive().optional(),
  heightMm: z.number().int().positive().optional(),
  weightKg: z.number().finite().positive().max(9999999).optional(),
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
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "products:read")) {
    return NextResponse.json({ error: "Your role cannot view products." }, { status: 403 });
  }

  // A catalogue can hold lakhs of products, so only one page is ever read and sent.
  const params = req.nextUrl.searchParams, { q, like, limit, offset } = readPage(params);
  const category = params.get("category") === "NONE" ? "NONE" : uuidOrNull(params.get("category"));
  const { products, total } = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const match = `p.tenant_id = $1 AND ($2::uuid IS NULL OR p.id = $2) AND ($3::text IS NULL OR ($3 = 'NONE' AND p.category_id IS NULL) OR p.category_id::text = $3)
        ${params.get("status") === "active" ? "AND p.status = 'active'" : ""}
        ${q ? `AND (p.sku ILIKE $4 ESCAPE '\\' OR p.name ILIKE $4 ESCAPE '\\' OR p.material ILIKE $4 ESCAPE '\\'
          OR p.category_id IN (SELECT id FROM product_categories WHERE tenant_id = $1 AND (name ILIKE $4 ESCAPE '\\' OR code ILIKE $4 ESCAPE '\\')))` : ""}`;
      const values = [session.user.tenantId, uuidOrNull(params.get("id")), category, ...(q ? [like] : [])];
      const total = (await client.query(`SELECT count(*)::int total FROM products p WHERE ${match}`, values)).rows[0].total as number;
      const res = await client.query(
        `WITH page AS (SELECT p.* FROM products p WHERE ${match} ORDER BY p.created_at DESC, p.id LIMIT ${limit} OFFSET ${offset})
         SELECT p.id, p.sku, p.name, p.description, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.weight_kg, p.tolerance_mm, p.status, p.created_at, to_jsonb(p)->>'construction_specs' AS construction_specs,
                pc.id AS category_id, pc.name AS category_name, pc.code AS category_code,
                COALESCE(d.drawing_count, 0) AS drawing_count, COALESCE(d.current_drawings, '[]'::jsonb) AS current_drawings
         FROM page p
         LEFT JOIN product_categories pc ON pc.id = p.category_id AND pc.tenant_id = p.tenant_id
         LEFT JOIN (SELECT pd.product_id, count(*)::int drawing_count,
                      jsonb_agg(jsonb_build_object('id', pd.id, 'drawingNumber', pd.drawing_number, 'title', pd.title, 'version', pd.version,
                        'isCurrent', pd.is_current, 'sha256Checksum', pd.sha256_checksum, 'fileUrl', pd.file_url)) FILTER (WHERE pd.is_current) current_drawings
                    FROM product_drawings pd WHERE pd.tenant_id = $1 AND pd.product_id IN (SELECT id FROM page) GROUP BY pd.product_id) d ON d.product_id = p.id
         ORDER BY p.created_at DESC, p.id`, values);
      return { products: res.rows, total };
    }
  );

  return NextResponse.json({ success: true, products, total, hasMore: offset + products.length < total });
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
      if (data.constructionSpecs && !(await scopeReady(client))) return null;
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
           length_mm, width_mm, height_mm, tolerance_mm, weight_kg, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active')
         RETURNING id, sku, name, description, material, finish, length_mm, width_mm, height_mm, tolerance_mm, weight_kg, status, created_at`,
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
          data.weightKg ?? null,
        ]
      );
      if (data.constructionSpecs && await scopeReady(client))
        await client.query("UPDATE products SET construction_specs=$3 WHERE tenant_id=$1 AND id=$2", [session.user.tenantId, res.rows[0].id, data.constructionSpecs]);
      return res.rows[0];
    }
  );

  if (!newProduct) return NextResponse.json({ error: `Construction details: ${NOT_READY}` }, { status: 409 });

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
