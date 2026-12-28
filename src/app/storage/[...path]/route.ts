import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import { recordAuditEvent } from "@/lib/audit";
import path from "path";

const ALLOWED_DRAWING_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/dxf",
  "image/vnd.dxf",
]);

function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(name || "document");
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "document";
}

function escapeLikeLiteral(val: string): string {
  return val.replace(/[\\%_]/g, "\\$&");
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params;

  // 1. Validate path segments against traversal, control chars, and arbitrary subfolders
  if (
    !segments ||
    segments.length === 0 ||
    segments.some(
      (s) =>
        !s ||
        s === "." ||
        s === ".." ||
        s.includes("..") ||
        s.includes("\\") ||
        s.includes("\0") ||
        /[\r\n]/.test(s)
    )
  ) {
    return NextResponse.json({ error: "Invalid storage path." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // 2. BUG-003 FIX: Strictly block direct access to private QC evidence through /storage/[...path].
  // All evidence MUST go through /api/qc/evidence/[id]/view (RBAC + SHA-256 + audit logging).
  const normalizedRoot = segments[0].toLowerCase();
  if (
    normalizedRoot === "evidence" ||
    normalizedRoot === "private" ||
    normalizedRoot === "orig" ||
    normalizedRoot === "complaints" ||
    normalizedRoot === "capa" ||
    segments.some((s) => /^(orig|wm|drv|thumb)_/i.test(s))
  ) {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "STORAGE_DIRECT_EVIDENCE_BLOCKED",
      entityType: "security",
      changes: { path: segments.join("/") },
    }).catch(() => {});

    return NextResponse.json(
      {
        error: "Forbidden: QC evidence cannot be accessed directly via /storage. Use /api/qc/evidence/[id]/view.",
      },
      { status: 403 }
    );
  }

  // 3. Only CAD/product drawings may be served here; require cad:read permission
  if (normalizedRoot !== "drawings") {
    return NextResponse.json({ error: "Forbidden: Access to this storage namespace is denied." }, { status: 403 });
  }

  if (!hasPermission(session.user.roleId, "cad:read") && !session.user.isSuperAdmin) {
    return NextResponse.json({ error: "Forbidden: Missing cad:read permission." }, { status: 403 });
  }

  // 4. Enforce tenant segment matches active session tenant when present
  if (segments.length >= 3 && segments[1] !== session.user.tenantId) {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "STORAGE_CROSS_TENANT_BLOCKED",
      entityType: "security",
      changes: { attemptedTenantSegment: segments[1], path: segments.join("/") },
    }).catch(() => {});

    return NextResponse.json({ error: "Forbidden: Cross-tenant storage access denied." }, { status: 403 });
  }

  const safeFileName = path.basename(segments[segments.length - 1]);
  const likeSuffix = `%/${escapeLikeLiteral(safeFileName)}`;

  const drawing = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT pd.id, pd.file_name, pd.mime_type, pd.file_url, pd.sha256_checksum, pd.metadata
         FROM product_drawings pd
         WHERE pd.tenant_id = $1 AND (pd.file_name = $2 OR pd.file_url LIKE $3 ESCAPE '\\')
         LIMIT 1`,
        [session.user.tenantId, safeFileName, likeSuffix]
      );
      return res.rows[0] || null;
    }
  );

  if (!drawing) {
    return NextResponse.json({ error: "Drawing file not found." }, { status: 404 });
  }

  let buf: Buffer | null = null;
  if (drawing.metadata && typeof drawing.metadata === "object") {
    const meta = drawing.metadata as Record<string, unknown>;
    if (typeof meta.fileBase64 === "string" && meta.fileBase64.length > 0) {
      const candidate = Buffer.from(meta.fileBase64, "base64");
      if (drawing.sha256_checksum) {
        const actualHash = crypto.createHash("sha256").update(candidate).digest("hex");
        if (actualHash !== drawing.sha256_checksum) {
          return NextResponse.json(
            { error: "Drawing integrity failure: SHA-256 checksum mismatch." },
            { status: 500 }
          );
        }
      }
      buf = candidate;
    }
  }

  if (!buf) {
    const storageFile = await getTenantFile({
      tenantId: session.user.tenantId,
      subfolder: "drawings",
      fileName: safeFileName,
    });
    if (storageFile && storageFile.buffer) {
      if (drawing.sha256_checksum && storageFile.sha256Checksum !== drawing.sha256_checksum) {
        return NextResponse.json(
          { error: "Drawing integrity failure: SHA-256 checksum mismatch." },
          { status: 500 }
        );
      }
      buf = storageFile.buffer;
    }
  }

  if (!buf) {
    return NextResponse.json({ error: "Storage file not found." }, { status: 404 });
  }

  const safeMime = ALLOWED_DRAWING_MIMES.has(drawing.mime_type)
    ? drawing.mime_type
    : "application/octet-stream";
  const downloadName = sanitizeDownloadFilename(drawing.file_name || safeFileName);
  const disposition = safeMime === "application/pdf" || safeMime.startsWith("image/") ? "inline" : "attachment";

  return new NextResponse(new Uint8Array(buf), {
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
