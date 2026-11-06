import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";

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

  const evidence = await withTenantContext(
    {
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      isSuperAdmin: session.user.isSuperAdmin,
    },
    async (client) => {
      const res = await client.query(
        `SELECT qe.*, u.full_name AS captured_by_name,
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
