import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { withTenantContext } from "@/db";

export async function GET(req: NextRequest) {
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

  const { searchParams } = new URL(req.url);
  const inspectionId = searchParams.get("inspectionId");
  const defectId = searchParams.get("defectId");
  const pieceNumber = searchParams.get("pieceNumber");

  if (!inspectionId) {
    return NextResponse.json({ error: "inspectionId parameter required" }, { status: 400 });
  }

  const evidenceList = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT qe.id, qe.inspection_id, qe.order_id, qe.order_item_id, qe.piece_number,
               qe.defect_id, qe.inspection_item_id, qe.evidence_type, qe.file_name,
               qe.file_size_bytes, qe.mime_type, qe.sha256_original, qe.sha256_watermarked,
               qe.sha256_derivative, qe.image_width, qe.image_height, qe.watermark_source,
               qe.is_duplicate, qe.device_captured_at, qe.server_received_at,
               qe.watermark_text_burned, qe.created_at, u.full_name AS captured_by_name,
               qd.defect_code, qd.description AS defect_description
        FROM qc_evidence qe
        JOIN users u ON u.id = qe.created_by
        LEFT JOIN qc_defects qd ON qd.id = qe.defect_id AND qd.tenant_id = qe.tenant_id
        WHERE qe.tenant_id = $1 AND qe.inspection_id = $2
      `;
      const params: unknown[] = [session.user.tenantId, inspectionId];

      if (defectId) {
        params.push(defectId);
        query += ` AND qe.defect_id = $${params.length}`;
      }

      if (pieceNumber) {
        params.push(parseInt(pieceNumber, 10));
        query += ` AND qe.piece_number = $${params.length}`;
      }

      query += ` ORDER BY qe.server_received_at DESC`;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ evidence: evidenceList });
}
