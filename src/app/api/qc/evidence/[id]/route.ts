import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";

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

  const canRead =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "qc:read_assigned") ||
    hasPermission(session.user.roleId, "evidence:capture") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");

  if (!canRead) {
    return NextResponse.json({ error: "Forbidden: Insufficient permissions." }, { status: 403 });
  }

  const evidence = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT qe.id, qe.tenant_id, qe.inspection_id, qe.order_id, qe.order_item_id,
                qe.piece_number, qe.defect_id, qe.inspection_item_id, qe.evidence_type,
                qe.file_name, qe.file_size_bytes, qe.mime_type,
                qe.sha256_original, qe.sha256_watermarked, qe.sha256_derivative,
                qe.image_width, qe.image_height, qe.watermark_source, qe.is_duplicate,
                qe.duplicate_of_evidence_id, qe.device_captured_at, qe.server_received_at,
                qe.watermark_text_burned, qe.created_at,
                u.full_name AS captured_by_name,
                qd.defect_code, qd.description AS defect_description
         FROM qc_evidence qe
         JOIN users u ON u.id = qe.created_by
         LEFT JOIN qc_defects qd ON qd.id = qe.defect_id AND qd.tenant_id = qe.tenant_id
         WHERE qe.tenant_id = $1 AND qe.id = $2`,
        [session.user.tenantId, evidenceId]
      );
      return res.rows[0] || null;
    }
  );

  if (!evidence) {
    return NextResponse.json({ error: "Evidence record not found or access denied." }, { status: 404 });
  }

  return NextResponse.json({ evidence });
}
