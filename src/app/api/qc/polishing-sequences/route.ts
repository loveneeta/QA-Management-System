import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const createPolishingStepSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  stepNumber: z.number().int().min(1),
  stepName: z.string().min(1),
  processType: z.enum(["sanding", "staining", "sealing", "coating", "polishing", "buffing"]).default("polishing"),
  gritOrMaterial: z.string().optional(),
  cureTimeHours: z.number().min(0).default(0),
  inspectionCriteria: z.string().min(1),
  isMandatory: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const productId = searchParams.get("productId");

  try {
    const steps = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        let query = `
          SELECT ps.*, p.name AS product_name, p.sku AS product_sku
          FROM qc_polishing_sequences ps
          LEFT JOIN products p ON p.id = ps.product_id AND p.tenant_id = ps.tenant_id
          WHERE ps.tenant_id = $1
        `;
        const params: any[] = [session.user.tenantId];

        if (productId) {
          query += ` AND (ps.product_id = $2 OR ps.product_id IS NULL)`;
          params.push(productId);
        }

        query += ` ORDER BY ps.step_number ASC`;

        const res = await client.query(query, params);
        return res.rows;
      }
    );

    return NextResponse.json({ steps });
  } catch (error: any) {
    console.error("GET /api/qc/polishing-sequences error:", error);
    return NextResponse.json({ error: error.message || "Failed to fetch polishing sequences" }, { status: 500 });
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
  if (!roleId || (!hasPermission(roleId, "qc:manage_polishing") && !session.user.isSuperAdmin)) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions to configure polishing sequences" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const validated = createPolishingStepSchema.parse(body);

    const step = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const insertRes = await client.query(
          `INSERT INTO qc_polishing_sequences (
            tenant_id, product_id, step_number, step_name, process_type,
            grit_or_material, cure_time_hours, inspection_criteria, is_mandatory
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
          RETURNING *`,
          [
            session.user.tenantId,
            validated.productId || null,
            validated.stepNumber,
            validated.stepName,
            validated.processType,
            validated.gritOrMaterial || null,
            validated.cureTimeHours,
            validated.inspectionCriteria,
            validated.isMandatory,
          ]
        );

        return insertRes.rows[0];
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "POLISHING_STEP_CREATED",
      entityType: "qc_polishing_sequence",
      entityId: step.id,
      changes: {
        stepNumber: step.step_number,
        stepName: step.step_name,
        processType: step.process_type,
      },
    });

    return NextResponse.json({ step }, { status: 201 });
  } catch (error: any) {
    console.error("POST /api/qc/polishing-sequences error:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors }, { status: 400 });
    }
    return NextResponse.json({ error: error.message || "Failed to create polishing sequence step" }, { status: 500 });
  }
}
