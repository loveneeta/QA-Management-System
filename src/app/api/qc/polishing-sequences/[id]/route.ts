import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { createPolishingStepSchema } from "@/lib/qc/setup-schemas";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const roleId = session.user.roleId;
  if (!roleId || (!hasPermission(roleId, "qc:manage_polishing") && !session.user.isSuperAdmin)) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions" }, { status: 403 });
  }

  try {
    await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        await client.query(
          `DELETE FROM qc_polishing_sequences WHERE id = $1 AND tenant_id = $2`,
          [id, session.user.tenantId]
        );
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "POLISHING_STEP_DELETED",
      entityType: "qc_polishing_sequence",
      entityId: id,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/qc/polishing-sequences/[id] error:", error);
    return NextResponse.json({ error: "Failed to delete polishing step" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "qc:manage_polishing")) return NextResponse.json({ error: "Your role cannot change this." }, { status: 403 });
  const parsed = createPolishingStepSchema.safeParse(await req.json().catch(() => null));
  if (!/^[0-9a-f-]{36}$/i.test(id) || !parsed.success) return NextResponse.json({ error: "Check the name and numbers." }, { status: 400 });
  const v = parsed.data;
  const row = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    return (await client.query(`UPDATE qc_polishing_sequences SET step_number=$3,step_name=$4,process_type=$5,grit_or_material=$6,cure_time_hours=$7,inspection_criteria=$8,is_mandatory=$9 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [tenantId, id, v.stepNumber, v.stepName, v.processType, v.gritOrMaterial || null, v.cureTimeHours, v.inspectionCriteria, v.isMandatory])).rows[0];
  });
  if (!row) return NextResponse.json({ error: "This record no longer exists." }, { status: 404 });
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "POLISHING_STEP_UPDATED", entityType: "qc_polishing_sequence", entityId: id, changes: v });
  return NextResponse.json({ success: true, record: row });
}
