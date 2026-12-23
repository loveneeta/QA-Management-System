import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { saveTenantFile } from "@/lib/storage";

const uploadDrawingSchema = z.object({
  drawingNumber: z.string().min(2).max(100),
  title: z.string().min(2).max(255),
  version: z.string().min(1).max(20).default("v1.0"),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(100).default("application/pdf"),
  fileBase64: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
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

  const drawings = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pd.id, pd.drawing_number, pd.title, pd.version,
                pd.file_url, pd.file_name, pd.file_size_bytes, pd.mime_type,
                pd.sha256_checksum, pd.is_current, pd.metadata, pd.created_at
         FROM product_drawings pd
         WHERE pd.tenant_id = $1 AND pd.product_id = $2
         ORDER BY pd.created_at DESC`,
        [session.user.tenantId, productId]
      );
      return res.rows.map((r) => ({
        ...r,
        file_url: `/api/products/${productId}/drawings/${r.id}/view`,
      }));
    }
  );

  return NextResponse.json({ success: true, drawings });
}

export async function POST(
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

  if (!hasPermission(session.user.roleId, "cad:manage") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Insufficient privileges to upload CAD drawings." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = uploadDrawingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation error", details: parsed.error.format() }, { status: 400 });
  }

  const { drawingNumber, title, version, fileName, mimeType, fileBase64, metadata } = parsed.data;

  // Convert base64 to buffer
  const buffer = Buffer.from(fileBase64, "base64");

  // Save to private tenant storage
  const fileMeta = await saveTenantFile({
    tenantId: session.user.tenantId,
    subfolder: "drawings",
    fileName: `${drawingNumber}-${version}-${fileName}`,
    buffer,
    mimeType,
  });

  const newDrawing = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      // 1. Verify product belongs to this tenant
      const prodCheck = await client.query(
        "SELECT id FROM products WHERE id = $1 AND tenant_id = $2",
        [productId, session.user.tenantId]
      );
      if (prodCheck.rows.length === 0) {
        throw new Error("Product not found in this company.");
      }

      // 2. Mark previous drawings for this product as not current
      await client.query(
        "UPDATE product_drawings SET is_current = false WHERE tenant_id = $1 AND product_id = $2",
        [session.user.tenantId, productId]
      );

      // 3. Insert new drawing record with SHA-256 checksum
      const res = await client.query(
        `INSERT INTO product_drawings (
           tenant_id, product_id, drawing_number, title, version,
           file_url, file_name, file_size_bytes, mime_type, sha256_checksum,
           is_current, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11)
         RETURNING id, drawing_number, title, version, file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current, metadata, created_at`,
        [
          session.user.tenantId,
          productId,
          drawingNumber,
          title,
          version,
          fileMeta.fileUrl,
          fileMeta.fileName,
          fileMeta.fileSizeBytes,
          fileMeta.mimeType,
          fileMeta.sha256Checksum,
          JSON.stringify({
            ...(metadata || {}),
            fileBase64,
          }),
        ]
      );
      return res.rows[0];
    }
  );

  await recordAuditEvent({
    tenantId: session.user.tenantId,
    userId: session.user.userId,
    actorRole: session.user.roleId,
    action: "CAD_DRAWING_UPLOADED",
    entityType: "product_drawing",
    entityId: newDrawing.id,
    changes: {
      productId,
      drawingNumber: newDrawing.drawing_number,
      version: newDrawing.version,
      sha256Checksum: newDrawing.sha256_checksum,
    },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, drawing: newDrawing }, { status: 201 });
}
