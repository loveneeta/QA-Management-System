import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import path from "path";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // Segment format: /storage/<subfolder>/<tenantId>/<fileName>
  // or /storage/<subfolder>/<extra>/<tenantId>/<fileName>
  const rawFileName = segments[segments.length - 1];
  const safeFileName = path.basename(rawFileName);

  // Check if it's a drawing
  const drawing = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pd.id, pd.file_name, pd.mime_type, pd.file_url, pd.metadata
         FROM product_drawings pd
         WHERE pd.tenant_id = $1 AND (pd.file_name = $2 OR pd.file_url LIKE '%/' || $2)
         LIMIT 1`,
        [session.user.tenantId, safeFileName]
      );
      return res.rows[0] || null;
    }
  );

  if (drawing) {
    let buf: Buffer | null = null;
    if (drawing.metadata && typeof drawing.metadata === "object") {
      const meta = drawing.metadata as Record<string, unknown>;
      if (typeof meta.fileBase64 === "string") {
        buf = Buffer.from(meta.fileBase64, "base64");
      }
    }
    if (!buf) {
      const storageFile = await getTenantFile({
        tenantId: session.user.tenantId,
        subfolder: "drawings",
        fileName: safeFileName,
      });
      if (storageFile && storageFile.buffer) {
        buf = storageFile.buffer;
      }
    }

    if (buf) {
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": drawing.mime_type || "application/pdf",
          "Content-Disposition": `inline; filename="${encodeURIComponent(drawing.file_name || safeFileName)}"`,
          "Cache-Control": "private, no-cache, no-store, must-revalidate",
        },
      });
    }
  }

  // Attempt general file retrieval from tenant storage
  try {
    const subfolder = segments.slice(0, segments.length - 2).join("/") || "drawings";
    const storageFile = await getTenantFile({
      tenantId: session.user.tenantId,
      subfolder,
      fileName: safeFileName,
    });
    if (storageFile && storageFile.buffer) {
      return new NextResponse(new Uint8Array(storageFile.buffer), {
        status: 200,
        headers: {
          "Content-Type": storageFile.mimeType || "application/octet-stream",
          "Content-Disposition": `inline; filename="${encodeURIComponent(safeFileName)}"`,
          "Cache-Control": "private, no-cache, no-store, must-revalidate",
        },
      });
    }
  } catch {
    // ignore
  }

  return NextResponse.json({ error: "Storage file not found." }, { status: 404 });
}
