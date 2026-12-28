import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSamplingRuleSchema } from "@/lib/qc/setup-schemas";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";


export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  if (!session.user.isSuperAdmin && !["qc:read_all", "qc:read_assigned", "qc:manage_sampling", "reports:view_all", "reports:read_all"].some((p) => hasPermission(session.user.roleId, p)))
    return NextResponse.json({ error: "Your role cannot view this setup." }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const stage = searchParams.get("stage") || "midline";

  try {
    const rules = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM qc_sampling_rules
           WHERE tenant_id = $1 AND stage = $2
           ORDER BY is_default DESC, created_at ASC`,
          [session.user.tenantId, stage]
        );
        return res.rows;
      }
    );

    return NextResponse.json({ rules });
  } catch (error: any) {
    console.error("GET /api/qc/sampling-rules error:", error);
    return NextResponse.json({ error: "Failed to fetch sampling rules" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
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
    return NextResponse.json({ error: "Forbidden: insufficient permissions to configure sampling rules" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const validated = createSamplingRuleSchema.parse(body);

    const rule = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        // If this is set as default, unset other defaults for this stage
        if (validated.isDefault) {
          await client.query(
            `UPDATE qc_sampling_rules SET is_default = FALSE WHERE tenant_id = $1 AND stage = $2`,
            [session.user.tenantId, validated.stage]
          );
        }

        const insertRes = await client.query(
          `INSERT INTO qc_sampling_rules (
            tenant_id, stage, name, rule_type, fixed_quantity, percentage,
            batch_sample_size, milestone_percentage, is_default, description
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          RETURNING *`,
          [
            session.user.tenantId,
            validated.stage,
            validated.name,
            validated.ruleType,
            validated.fixedQuantity || null,
            validated.percentage || null,
            validated.batchSampleSize || null,
            validated.milestonePercentage || null,
            validated.isDefault,
            validated.description || null,
          ]
        );

        return insertRes.rows[0];
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "SAMPLING_RULE_CREATED",
      entityType: "qc_sampling_rule",
      entityId: rule.id,
      changes: {
        name: rule.name,
        stage: rule.stage,
        ruleType: rule.rule_type,
        isDefault: rule.is_default,
      },
    });

    return NextResponse.json({ rule }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/qc/sampling-rules error:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    return NextResponse.json({ error: "Failed to create sampling rule" }, { status: 500 });
  }
}
