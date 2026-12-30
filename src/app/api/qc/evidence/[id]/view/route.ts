import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope, repairPhotoScope } from "@/lib/auth/inspection-scope";
import { withTenantContext } from "@/db";
import { getTenantFile } from "@/lib/storage";
import { recordAuditEvent } from "@/lib/audit";
import path from "path";

const SAFE_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

function sanitizeFilename(name: string): string {
  return path.basename(name || "evidence.jpg").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "evidence.jpg";
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: evidenceId } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evidenceId)) {
    return NextResponse.json({ error: "Invalid evidence ID." }, { status: 400 });
  }

  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  // RBAC: Must have a valid QC/audit/evidence read permission (blocks EMPLOYEE_REPORTER / INTEGRATION_SERVICE)
  const canReadAll =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");
  const canReadEvidence =
    canReadAll ||
    hasPermission(session.user.roleId, "qc:read_assigned") ||
    hasPermission(session.user.roleId, "evidence:capture") ||
    // The photos of a repair assigned to this person; the query below allows no others.
    hasPermission(session.user.roleId, "rework:update_assigned");

  if (!canReadEvidence) {
    return NextResponse.json(
      { error: "Forbidden: Insufficient permissions to view QC evidence." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const rawVariant = searchParams.get("variant") || "watermarked";
  const variant =
    rawVariant === "original" || rawVariant === "thumbnail" || rawVariant === "derivative"
      ? rawVariant
      : "watermarked";

  // If requesting raw original un-watermarked photo, restrict strictly to privileged roles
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
        `SELECT e.id, e.tenant_id, e.inspection_id, e.file_name, e.mime_type,
                e.original_file_path, e.watermarked_file_path,
                e.derivative_file_path, e.thumbnail_file_path,
                e.sha256_original, e.sha256_watermarked, e.sha256_derivative
         FROM qc_evidence e
         JOIN qc_inspections qi ON qi.id = e.inspection_id AND qi.tenant_id = e.tenant_id
         WHERE e.tenant_id = $1 AND e.id = $2
         ${canReadAll ? "" : `AND (${assignedInspectionScope(session.user.roleId, 3, "qi")} OR ${repairPhotoScope(3)})`}`,
        canReadAll ? [session.user.tenantId, evidenceId] : [session.user.tenantId, evidenceId, session.user.userId]
      );
      return res.rows[0] || null;
    }
  );

  if (!evidenceRecord) {
    return NextResponse.json({ error: "Evidence not found or access denied." }, { status: 404 });
  }

  let targetPath = evidenceRecord.watermarked_file_path;
  let expectedHash: string | null = evidenceRecord.sha256_watermarked;
  let contentType = SAFE_IMAGE_MIMES.has(evidenceRecord.mime_type) ? evidenceRecord.mime_type : "image/jpeg";

  if (variant === "original") {
    targetPath = evidenceRecord.original_file_path;
    expectedHash = evidenceRecord.sha256_original;
  } else if (variant === "thumbnail" && evidenceRecord.thumbnail_file_path) {
    targetPath = evidenceRecord.thumbnail_file_path;
    expectedHash = null; // thumbnails are non-evidentiary presentation assets
    contentType = "image/webp";
  } else if (variant === "derivative" && evidenceRecord.derivative_file_path) {
    targetPath = evidenceRecord.derivative_file_path;
    expectedHash = evidenceRecord.sha256_derivative || null;
    contentType = "image/webp";
  }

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
  if (expectedHash && fileData.sha256Checksum !== expectedHash) {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "EVIDENCE_INTEGRITY_MISMATCH",
      entityType: "qc_evidence",
      entityId: evidenceRecord.id,
      changes: { variant, expectedHash, actualHash: fileData.sha256Checksum },
    }).catch(() => {});

    return NextResponse.json(
      { error: "Evidence integrity failure: SHA-256 checksum mismatch (potential storage corruption/tampering)." },
      { status: 500 }
    );
  }

  if (variant === "original") {
    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: session.user.roleId,
      action: "EVIDENCE_ORIGINAL_VIEWED",
      entityType: "qc_evidence",
      entityId: evidenceRecord.id,
      changes: { inspectionId: evidenceRecord.inspection_id, variant },
    }).catch(() => {});
  }

  const downloadName = sanitizeFilename(evidenceRecord.file_name);

  return new NextResponse(new Uint8Array(fileData.buffer), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, no-cache, no-store, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `inline; filename="${downloadName}"`,
    },
  });
}
