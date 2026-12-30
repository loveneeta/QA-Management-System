import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { withTenantContext } from "@/db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const canReadAll =
    session.user.isSuperAdmin ||
    hasPermission(session.user.roleId, "qc:read_all") ||
    hasPermission(session.user.roleId, "reports:read_all") ||
    hasPermission(session.user.roleId, "reports:view_all");
  const canReadAssigned =
    hasPermission(session.user.roleId, "qc:read_assigned") ||
    hasPermission(session.user.roleId, "evidence:capture");

  if (!canReadAll && !canReadAssigned) {
    return NextResponse.json({ error: "Forbidden: Insufficient permissions." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const inspectionId = searchParams.get("inspectionId");
  const defectId = searchParams.get("defectId");
  const pieceNumber = searchParams.get("pieceNumber");

  if (!inspectionId) {
    return NextResponse.json({ error: "inspectionId parameter required" }, { status: 400 });
  }
  if (!UUID_RE.test(inspectionId)) {
    return NextResponse.json({ error: "Invalid inspectionId parameter." }, { status: 400 });
  }
  if (defectId && !UUID_RE.test(defectId)) {
    return NextResponse.json({ error: "Invalid defectId parameter." }, { status: 400 });
  }
  let parsedPiece: number | null = null;
  if (pieceNumber !== null) {
    if (!/^\d+$/.test(pieceNumber)) {
      return NextResponse.json({ error: "Invalid pieceNumber parameter." }, { status: 400 });
    }
    parsedPiece = parseInt(pieceNumber, 10);
  }

  const evidenceList = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      let query = `
        SELECT qe.id, qe.inspection_id, qe.order_id, qe.order_item_id, qe.piece_number, qe.photo_category,
               qe.defect_id, qe.inspection_item_id, qe.evidence_type, qe.file_name,
               qe.file_size_bytes, qe.mime_type, qe.sha256_original, qe.sha256_watermarked,
               qe.sha256_derivative, qe.image_width, qe.image_height, qe.watermark_source,
               qe.is_duplicate, qe.device_captured_at, qe.server_received_at,
               qe.watermark_text_burned, qe.created_at, u.full_name AS captured_by_name,
               qd.defect_code, qd.description AS defect_description
        FROM qc_evidence qe
        JOIN qc_inspections qi ON qi.id = qe.inspection_id AND qi.tenant_id = qe.tenant_id
        JOIN users u ON u.id = qe.created_by
        LEFT JOIN qc_defects qd ON qd.id = qe.defect_id AND qd.tenant_id = qe.tenant_id
        WHERE qe.tenant_id = $1 AND qe.inspection_id = $2
      `;
      const params: unknown[] = [session.user.tenantId, inspectionId];
      if (!canReadAll) {
        params.push(session.user.userId);
        query += ` AND ${assignedInspectionScope(session.user.roleId, params.length, "qi")}`;
      }

      if (defectId) {
        params.push(defectId);
        query += ` AND qe.defect_id = $${params.length}`;
      }

      if (parsedPiece !== null) {
        params.push(parsedPiece);
        query += ` AND qe.piece_number = $${params.length}`;
      }

      query += ` ORDER BY qe.server_received_at DESC`;

      const res = await client.query(query, params);
      return res.rows;
    }
  );

  return NextResponse.json({ evidence: evidenceList });
}
