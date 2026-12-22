import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import path from "path";
import { parseDxf } from "@/lib/cad/dxf";
import { z } from "zod";
import { recordAuditEvent } from "@/lib/audit";
import crypto from "crypto";

const ALLOWED_CAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/dxf",
  "image/vnd.dxf",
]);

function sanitizeDrawingFilename(name: string): string {
  return path.basename(name || "drawing.pdf").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "drawing.pdf";
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; drawingId: string }> }
) {
  const { id: productId, drawingId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "cad:read") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Missing cad:read permission." }, { status: 403 });
  }

  // Fetch drawing and product details with tenant isolation
  const drawingData = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pd.id, pd.drawing_number, pd.title, pd.version,
                pd.file_url, pd.file_name, pd.file_size_bytes, pd.mime_type,
                pd.sha256_checksum, pd.metadata,
                p.sku, p.name AS product_name, p.material, p.finish,
                p.length_mm, p.width_mm, p.height_mm, p.tolerance_mm,
                c.watermark_text
         FROM product_drawings pd
         JOIN products p ON p.id = pd.product_id
         JOIN companies c ON c.id = pd.tenant_id
         WHERE pd.tenant_id = $1 AND pd.product_id = $2 AND (pd.id::text = $3 OR pd.drawing_number = $3)
         LIMIT 1`,
        [session.user.tenantId, productId, drawingId]
      );
      return res.rows[0] || null;
    }
  );

  if (!drawingData) {
    return NextResponse.json({ error: "CAD drawing record not found or access denied." }, { status: 404 });
  }

  let fileBuffer: Buffer | null = null;
  const mimeType = drawingData.mime_type || "application/pdf";
  const fileName = drawingData.file_name || `${drawingData.drawing_number}.pdf`;

  // 1. Try database metadata base64 cache
  if (drawingData.metadata && typeof drawingData.metadata === "object") {
    const meta = drawingData.metadata as Record<string, unknown>;
    if (typeof meta.fileBase64 === "string" && meta.fileBase64.length > 0) {
      try {
        fileBuffer = Buffer.from(meta.fileBase64, "base64");
      } catch {
        fileBuffer = null;
      }
    }
  }

  // 2. Try disk/cloud storage if not found in metadata
  if (!fileBuffer) {
    try {
      const safeFileName = path.basename(drawingData.file_url || fileName);
      const storageFile = await getTenantFile({
        tenantId: session.user.tenantId,
        subfolder: "drawings",
        fileName: safeFileName,
      });
      if (storageFile && storageFile.buffer) {
        fileBuffer = storageFile.buffer;
      }
    } catch {
      fileBuffer = null;
    }
  }

  if (!fileBuffer) {
    return NextResponse.json({ error: "CAD drawing file is missing from secure storage." }, { status: 404 });
  }
  if (!drawingData.sha256_checksum ||
    crypto.createHash("sha256").update(fileBuffer).digest("hex") !== drawingData.sha256_checksum) {
    return NextResponse.json({ error: "CAD drawing integrity check failed." }, { status: 409 });
  }

  if (req.nextUrl.searchParams.get("preview") === "dxf") {
    if (!/\.dxf$/i.test(fileName)) return NextResponse.json({ error: "This drawing is not a DXF." }, { status: 400 });
    if (fileBuffer.length > 10 * 1024 * 1024) return NextResponse.json({ error: "DXF preview supports files up to 10 MB." }, { status: 413 });
    try {
      const preview = parseDxf(fileBuffer.toString("utf8"));
      const meta = drawingData.metadata as Record<string, unknown> | null;
      return NextResponse.json({ preview, review: meta?.dimensionReview || null,
        canReview: hasPermission(session.user.roleId, "cad:manage") || session.user.isSuperAdmin },
        { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to parse DXF." }, { status: 422 });
    }
  }

  const safeMime = ALLOWED_CAD_MIMES.has(mimeType) ? mimeType : "application/octet-stream";
  const safeName = sanitizeDrawingFilename(fileName);
  const disposition = safeMime === "application/pdf" || safeMime.startsWith("image/") ? "inline" : "attachment";

  return new NextResponse(new Uint8Array(fileBuffer), {
    status: 200,
    headers: {
      "Content-Type": safeMime,
      "Content-Disposition": `${disposition}; filename="${safeName}"`,
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const reviewSchema = z.object({
  length: z.number().finite().positive().nullable(),
  width: z.number().finite().positive().nullable(),
  height: z.number().finite().positive().nullable(),
  note: z.string().trim().min(3).max(1000),
  annotations: z.array(z.object({
    feature: z.string().trim().min(1).max(100),
    characteristic: z.enum(["straightness", "flatness", "circularity", "cylindricity", "parallelism",
      "perpendicularity", "angularity", "position", "line profile", "surface profile", "circular run-out", "total run-out"]),
    tolerance: z.number().finite().positive(),
    datums: z.string().trim().max(50),
  })).max(50).default([]),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; drawingId: string }> }) {
  const { id, drawingId } = await params;
  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = cookie ? await getSession(cookie) : null;
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(session.user.roleId, "cad:manage") && !session.user.isSuperAdmin)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = reviewSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !Object.values(parsed.data).slice(0, 3).some(v => v !== null))
    return NextResponse.json({ error: "Enter at least one verified dimension and a review note." }, { status: 400 });
  const review = { ...parsed.data, reviewedBy: session.user.userId, reviewedAt: new Date().toISOString() };
  const updated = await withTenantContext({ tenantId: session.user.tenantId, userId: session.user.userId,
    isSuperAdmin: session.user.isSuperAdmin }, async client => {
    const res = await client.query(
      `UPDATE product_drawings SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb
       WHERE tenant_id = $2 AND product_id = $3 AND id::text = $4 AND lower(file_name) LIKE '%.dxf'
       RETURNING id`, [JSON.stringify({ dimensionReview: review }), session.user.tenantId, id, drawingId]);
    return res.rows[0];
  });
  if (!updated) return NextResponse.json({ error: "DXF drawing not found." }, { status: 404 });
  await recordAuditEvent({ tenantId: session.user.tenantId, userId: session.user.userId, actorRole: session.user.roleId,
    action: "CAD_DIMENSIONS_REVIEWED", entityType: "product_drawing", entityId: updated.id,
    changes: review, ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1" });
  return NextResponse.json({ success: true, review });
}
