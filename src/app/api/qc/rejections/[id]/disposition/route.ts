import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { withTenantContext } from "@/db";
import { hasPermission } from "@/lib/auth/roles";
import { recordAuditEvent } from "@/lib/audit";

const dispositionSchema = z.object({
  dispositionStatus: z.enum([
    "scrap",
    "return_to_vendor",
    "downgrade",
    "authorized_disposition",
  ]),
  dispositionNotes: z.string().min(1, "Disposition justification/notes are mandatory"),
});

class DispositionError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid rejection ID." }, { status: 400 });
  }
  const sessionId = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const session = await getSession(sessionId);
  if (!session || !session.user.tenantId) {
    return NextResponse.json({ error: "Active company context required." }, { status: 403 });
  }

  const roleId = session.user.roleId;
  // Segregation of Duties: strictly require rejection:disposition (QA Manager or Company Admin)
  if (!session.user.isSuperAdmin && (!roleId || !hasPermission(roleId, "rejection:disposition"))) {
    return NextResponse.json(
      { error: "Forbidden: only authorized QA Managers or Company Admins can disposition rejected goods" },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const validated = dispositionSchema.parse(body);

    const updated = await withTenantContext(
      {
        tenantId: session.user.tenantId,
        userId: session.user.userId,
        isSuperAdmin: session.user.isSuperAdmin,
      },
      async (client) => {
        const checkRes = await client.query(
          `SELECT id, disposition_status FROM qc_rejections WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [id, session.user.tenantId]
        );
        if (checkRes.rows.length === 0) {
          throw new DispositionError("Rejection record not found", 404);
        }
        if (checkRes.rows[0].disposition_status !== "pending_disposition") {
          throw new DispositionError(
            `Rejection record has already been dispositioned (${checkRes.rows[0].disposition_status}).`,
            409
          );
        }

        const updateRes = await client.query(
          `
          UPDATE qc_rejections
          SET disposition_status = $1,
              disposition_notes = $2,
              dispositioned_by = $3,
              dispositioned_at = NOW()
          WHERE id = $4 AND tenant_id = $5
          RETURNING *
          `,
          [
            validated.dispositionStatus,
            validated.dispositionNotes,
            session.user.userId,
            id,
            session.user.tenantId,
          ]
        );

        return updateRes.rows[0];
      }
    );

    await recordAuditEvent({
      tenantId: session.user.tenantId,
      userId: session.user.userId,
      actorRole: roleId,
      action: "REJECTION_DISPOSITION_AUTHORIZED",
      entityType: "qc_rejection",
      entityId: id,
      changes: {
        dispositionStatus: updated.disposition_status,
        notes: updated.disposition_notes,
      },
    });

    return NextResponse.json({ rejection: updated });
  } catch (error: any) {
    if (error instanceof DispositionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    console.error("POST /api/qc/rejections/[id]/disposition error:", error);
    return NextResponse.json({ error: "Failed to authorize disposition" }, { status: 500 });
  }
}
