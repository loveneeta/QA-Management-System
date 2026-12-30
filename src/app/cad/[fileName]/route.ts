import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import path from "path";

const ALLOWED_CAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/dxf",
  "image/vnd.dxf",
]);

function escapeLikeLiteral(val: string): string {
  return val.replace(/[\\%_]/g, "\\$&");
}

function sanitizeFilename(name: string): string {
  return path.basename(name || "drawing.pdf").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "drawing.pdf";
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ fileName: string }> }
) {
  const { fileName } = await params;
  const safeFileName = path.basename(fileName || "");
  if (!safeFileName || safeFileName.includes("..") || safeFileName.includes("\0") || /[\r\n\\]/.test(fileName)) {
    return NextResponse.json({ error: "Invalid filename." }, { status: 400 });
  }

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

  const likeSuffix = `%/${escapeLikeLiteral(safeFileName)}`;

  const drawingData = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pd.id, pd.drawing_number, pd.title, pd.version,
                pd.file_url, pd.file_name, pd.mime_type, pd.sha256_checksum, pd.metadata
         FROM product_drawings pd
         JOIN products p ON p.id = pd.product_id AND p.tenant_id = pd.tenant_id
         WHERE pd.tenant_id = $1 AND (pd.file_name = $2 OR pd.file_url LIKE $3 ESCAPE '\\')
         LIMIT 1`,
        [session.user.tenantId, safeFileName, likeSuffix]
      );
      return res.rows[0] || null;
    }
  );

  // BUG-012 FIX: Do not fabricate synthetic placeholder PDFs for unknown/missing CAD records.
  if (!drawingData) {
    return NextResponse.json({ error: "CAD drawing not found or access denied." }, { status: 404 });
  }

  let fileBuffer: Buffer | null = null;
  if (drawingData.metadata && typeof drawingData.metadata === "object") {
    const meta = drawingData.metadata as Record<string, unknown>;
    if (typeof meta.fileBase64 === "string" && meta.fileBase64.length > 0) {
      const candidate = Buffer.from(meta.fileBase64, "base64");
      if (drawingData.sha256_checksum) {
        const actualHash = crypto.createHash("sha256").update(candidate).digest("hex");
        if (actualHash !== drawingData.sha256_checksum) {
          return NextResponse.json(
            { error: "CAD drawing integrity failure: SHA-256 checksum mismatch." },
            { status: 500 }
          );
        }
      }
      fileBuffer = candidate;
    }
  }

  if (!fileBuffer) {
    const storageFile = await getTenantFile({
      tenantId: session.user.tenantId,
      subfolder: "drawings",
      fileName: sanitizeFilename(drawingData.file_url || drawingData.file_name || safeFileName),
    });
    if (storageFile && storageFile.buffer) {
      if (drawingData.sha256_checksum && storageFile.sha256Checksum !== drawingData.sha256_checksum) {
        return NextResponse.json(
          { error: "CAD drawing integrity failure: SHA-256 checksum mismatch." },
          { status: 500 }
        );
      }
      fileBuffer = storageFile.buffer;
    }
  }

  if (!fileBuffer) {
    return NextResponse.json(
      { error: "CAD drawing file is missing from secure storage." },
      { status: 404 }
    );
  }

  const safeMime = ALLOWED_CAD_MIMES.has(drawingData.mime_type)
    ? drawingData.mime_type
    : "application/octet-stream";
  const downloadName = sanitizeFilename(drawingData.file_name || safeFileName);
  const disposition = safeMime === "application/pdf" || safeMime.startsWith("image/") ? "inline" : "attachment";

  return new NextResponse(new Uint8Array(fileBuffer), {
    status: 200,
    headers: {
      "Content-Type": safeMime,
      "Content-Disposition": `${disposition}; filename="${downloadName}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
    },
  });
}
