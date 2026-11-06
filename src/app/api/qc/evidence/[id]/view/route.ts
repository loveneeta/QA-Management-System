import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import path from "path";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: evidenceId } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const variant = searchParams.get("variant") === "original" ? "original" : "watermarked";

  // If requesting raw original un-watermarked photo, restrict to privileged roles
  if (variant === "original") {
    const privilegedRoles = ["QA_MANAGER", "COMPANY_ADMIN", "AUDITOR", "PLATFORM_SUPER_ADMIN"];
    if (!privilegedRoles.includes(session.user.roleId) && !session.user.isSuperAdmin) {
      return NextResponse.json(
        { error: "Forbidden: Original pristine evidence can only be inspected by QA Managers or Auditors." },
        { status: 403 }
      );
    }
  }

  const evidenceRecord = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT id, tenant_id, inspection_id, file_name, mime_type,
                original_file_path, watermarked_file_path,
                sha256_original, sha256_watermarked
         FROM qc_evidence
         WHERE tenant_id = $1 AND id = $2`,
        [session.user.tenantId, evidenceId]
      );
      return res.rows[0] || null;
    }
  );

  if (!evidenceRecord) {
    return NextResponse.json({ error: "Evidence not found or access denied." }, { status: 404 });
  }

  const targetPath =
    variant === "original" ? evidenceRecord.original_file_path : evidenceRecord.watermarked_file_path;
  const expectedHash =
    variant === "original" ? evidenceRecord.sha256_original : evidenceRecord.sha256_watermarked;

  // Extract fileName from fileUrl (/storage/evidence/<inspId>/<tenantId>/<fileName>)
  const safeFileName = path.basename(targetPath);
  const subfolder = `evidence/${evidenceRecord.inspection_id}`;

  const fileData = await getTenantFile({
    tenantId: session.user.tenantId,
    subfolder,
    fileName: safeFileName,
  });

  if (!fileData) {
    return NextResponse.json({ error: "Evidence file missing from secure storage." }, { status: 404 });
  }

  // CRYPTOGRAPHIC INTEGRITY CHECK: Fail closed if file checksum doesn't match recorded hash
  if (fileData.sha256Checksum !== expectedHash) {
    return NextResponse.json(
      { error: "Evidence integrity failure: SHA-256 checksum mismatch (potential storage corruption/tampering)." },
      { status: 500 }
    );
  }

  return new NextResponse(new Uint8Array(fileData.buffer), {
    status: 200,
    headers: {
      "Content-Type": evidenceRecord.mime_type || "image/jpeg",
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename="${evidenceRecord.file_name}"`,
    },
  });
}
