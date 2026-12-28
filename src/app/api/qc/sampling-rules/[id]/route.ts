import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { createSamplingRuleSchema } from "@/lib/qc/setup-schemas";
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
  if (!roleId || (!hasPermission(roleId, "qc:manage_sampling") && !session.user.isSuperAdmin)) {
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
          `DELETE FROM qc_sampling_rules WHERE id = $1 AND tenant_id = $2`,
          [id, session.user.tenantId]
        );
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "SAMPLING_RULE_DELETED",
      entityType: "qc_sampling_rule",
      entityId: id,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("DELETE /api/qc/sampling-rules/[id] error:", error);
    return NextResponse.json({ error: "Failed to delete sampling rule" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await getSession(req.cookies.get(SESSION_COOKIE_NAME)?.value || "");
  if (!session?.user.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { tenantId, userId, roleId, isSuperAdmin } = session.user;
  if (!isSuperAdmin && !hasPermission(roleId, "qc:manage_sampling")) return NextResponse.json({ error: "Your role cannot change this." }, { status: 403 });
  const parsed = createSamplingRuleSchema.safeParse(await req.json().catch(() => null));
  if (!/^[0-9a-f-]{36}$/i.test(id) || !parsed.success) return NextResponse.json({ error: "Check the name and numbers." }, { status: 400 });
  const v = parsed.data;
  const row = await withTenantContext({ tenantId, userId, isSuperAdmin }, async (client) => {
    if (v.isDefault) await client.query("UPDATE qc_sampling_rules SET is_default=false WHERE tenant_id=$1 AND stage=$2 AND id<>$3", [tenantId, v.stage, id]);
    return (await client.query(`UPDATE qc_sampling_rules SET name=$3,rule_type=$4,fixed_quantity=$5,percentage=$6,batch_sample_size=$7,milestone_percentage=$8,is_default=$9,description=$10,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id`, [tenantId, id, v.name, v.ruleType, v.fixedQuantity || null, v.percentage || null, v.batchSampleSize || null, v.milestonePercentage || null, v.isDefault, v.description || null])).rows[0];
  });
  if (!row) return NextResponse.json({ error: "This record no longer exists." }, { status: 404 });
  await recordAuditEvent({ tenantId, userId, actorRole: roleId, action: "SAMPLING_RULE_UPDATED", entityType: "qc_sampling_rule", entityId: id, changes: v });
  return NextResponse.json({ success: true, record: row });
}
