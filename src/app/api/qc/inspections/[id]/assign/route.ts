import { NextRequest } from "next/server";
import { z } from "zod";
import { answer, body, handle, isId, Refused } from "@/lib/api/handler";
import { tell } from "@/lib/notify";
import { activeInspector } from "@/lib/qc/inspectors";

const input = z.object({ inspectorId: z.string().uuid() }).strict();

/** Gives an unfinished inspection to somebody else. Work already recorded stays with it. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!isId(id)) return answer({ error: "Inspection not found." }, 404);
  return handle(req, ["qc:create"], async (c, me) => {
    const { inspectorId } = await body(req, input, "Choose an inspector.");
    const i = (await c.query("SELECT inspection_number,status,inspector_id FROM qc_inspections WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [me.tenantId, id])).rows[0];
    if (!i) throw new Refused("Inspection not found.", 404);
    if (!["draft", "assigned", "in_progress"].includes(i.status)) throw new Refused("This inspection is already submitted, so it cannot be given to somebody else.", 409);
    if (i.inspector_id === inspectorId) throw new Refused("This person already has it.", 409);
    const to = await activeInspector(c, me.tenantId, inspectorId); if (!to) throw new Refused("Choose an active inspector or QA manager in this company.");
    await c.query("UPDATE qc_inspections SET inspector_id=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2", [me.tenantId, id, inspectorId]);
    const at = new Date().toISOString();
    await tell(c, me.tenantId, me.userId, { users: [inspectorId] }, `${i.inspection_number} is assigned to you.`, { type: "inspection", id }, `assigned:${at}`);
    await tell(c, me.tenantId, me.userId, { users: [i.inspector_id] }, `${i.inspection_number} was given to ${to.full_name}.`, { type: "inspection", id }, `moved:${at}`);
    return { body: { success: true, inspector: to }, audit: { action: "INSPECTION_ASSIGNED", entityType: "qc_inspection", entityId: id, changes: { from: i.inspector_id, to: inspectorId } } };
  });
}
