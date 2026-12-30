import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";
import { saveTenantFile } from "@/lib/storage";
import { drawingSpecificationsSchema } from "@/lib/cad/specifications";
import { checkDrawingFile } from "@/lib/cad/files";
import { parseDxf } from "@/lib/cad/dxf";

// The file itself is kept beside the metadata; sending it with every list made drawings slow to open.
const withoutFile = (metadata: Record<string, unknown> | null) => { const { fileBase64: _file, ...rest } = metadata || {}; return rest; };
class DrawingError extends Error { constructor(message: string, readonly status: number) { super(message); } }

const uploadDrawingSchema = z.object({
  drawingNumber: z.string().min(2).max(100),
  title: z.string().min(2).max(255),
  version: z.string().min(1).max(20).default("v1.0"),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(100).default("application/pdf"),
  fileBase64: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
  specifications: drawingSpecificationsSchema.optional(),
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
  if (!session.user.isSuperAdmin && !hasPermission(session.user.roleId, "cad:read")) {
    return NextResponse.json({ error: "Your role cannot view drawings." }, { status: 403 });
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
                pd.sha256_checksum, pd.is_current, pd.metadata - 'fileBase64' AS metadata, pd.created_at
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

  const { drawingNumber, title, version, fileName, fileBase64, metadata, specifications } = parsed.data;
  const hasSpecifications = Object.values(specifications || {}).some((value) => value !== undefined);

  // Convert base64 to buffer
  const buffer = Buffer.from(fileBase64, "base64");
  let mimeType: string;
  try {
    mimeType = checkDrawingFile(fileName, buffer);
    if (mimeType === "application/dxf" && !parseDxf(buffer.toString("utf8")).shapes.length)
      throw new Error("No 2D drawing was found in this DXF. Export a 2D view and try again.");
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "This drawing could not be read." }, { status: 400 });
  }

  // Check before storing, so a refused upload leaves no file behind.
  const refusal = await withTenantContext({ tenantId: session.user.tenantId, userId: session.user.userId, isSuperAdmin: session.user.isSuperAdmin },
    async (client) => {
      if (!(await client.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [productId, session.user.tenantId])).rowCount)
        return new DrawingError("Product not found in this company.", 404);
      return (await client.query("SELECT 1 FROM product_drawings WHERE tenant_id = $1 AND product_id = $2 AND version = $3", [session.user.tenantId, productId, version])).rowCount
        ? new DrawingError(`Version ${version} already exists for this product. Use the next version number.`, 409) : null;
    });
  if (refusal) return NextResponse.json({ error: refusal.message }, { status: refusal.status });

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
            ...(hasSpecifications ? { specifications } : {}),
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
      ...(hasSpecifications ? { specifications } : {}),
    },
    ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
  });

  return NextResponse.json({ success: true, drawing: { ...newDrawing, metadata: withoutFile(newDrawing.metadata) } }, { status: 201 });
}
