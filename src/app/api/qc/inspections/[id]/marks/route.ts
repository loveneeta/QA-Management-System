import { NextRequest } from "next/server";
import type { PoolClient } from "pg";
import { z } from "zod";
import { answer, body, handle, isId, Refused, type Caller } from "@/lib/api/handler";
import { assignedInspectionScope } from "@/lib/auth/inspection-scope";
import { NOT_READY } from "@/lib/operations/ready";
import { AREAS } from "@/lib/qc/marks";
import { scopeReady } from "@/lib/scope/ready";

type Params = { params: Promise<{ id: string }> };
const mark = z.object({ pieceNumber: z.number().int().positive(), area: z.enum(Object.keys(AREAS) as [keyof typeof AREAS, ...(keyof typeof AREAS)[]]), x: z.number().min(0).max(100), y: z.number().min(0).max(100), note: z.string().trim().max(500).nullish() }).strict();
const READ = ["qc:read_all", "qc:read_assigned", "reports:view_all", "reports:read_all"];
/** The inspection, if this person may work on it and it is still open. */
async function openInspection(c: PoolClient, me: Caller, id: string) {
  if (!(await scopeReady(c))) throw new Refused(NOT_READY, 409);
  const i = (await c.query("SELECT inspector_id,status,drawing_id,inspected_quantity FROM qc_inspections WHERE tenant_id=$1 AND id=$2 FOR UPDATE", [me.tenantId, id])).rows[0];
  if (!i) throw new Refused("Inspection not found.", 404);
  if (!me.can("qc:update_all") && i.inspector_id !== me.userId) throw new Refused("This inspection is not assigned to you.", 403);
  if (!["draft", "assigned", "in_progress"].includes(i.status)) throw new Refused("This inspection is submitted, so its marks cannot change.", 409);
  return i;
}

/** Places on the drawing that were checked and found good. Defects have their own pins. */
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params; if (!isId(id)) return answer({ error: "Inspection not found." }, 404);
  return handle(req, READ, async (c, me) => {
    if (!(await scopeReady(c))) return { body: { ready: false, marks: [] } };
    const all = me.can("qc:read_all") || me.can("reports:view_all") || me.can("reports:read_all");
    return { body: { ready: true, marks: (await c.query(`SELECT m.id,m.piece_number,m.area,m.cad_x::float x,m.cad_y::float y,m.note FROM qc_drawing_marks m JOIN qc_inspections qi ON qi.id=m.inspection_id AND qi.tenant_id=m.tenant_id
      WHERE m.tenant_id=$1 AND m.inspection_id=$2 ${all ? "" : `AND ${assignedInspectionScope(me.roleId, 3)}`} ORDER BY m.created_at LIMIT 2000`, all ? [me.tenantId, id] : [me.tenantId, id, me.userId])).rows } };
  });
}
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params; if (!isId(id)) return answer({ error: "Inspection not found." }, 404);
  return handle(req, ["qc:update_all", "qc:update_assigned"], async (c, me) => {
    const v = await body(req, mark, "Choose what you checked, then tap the drawing."), i = await openInspection(c, me, id);
    if (!i.drawing_id) throw new Refused("This inspection has no drawing.", 409);
    if (v.pieceNumber > i.inspected_quantity) throw new Refused("That piece is not part of this inspection.");
    const r = (await c.query("INSERT INTO qc_drawing_marks(tenant_id,inspection_id,drawing_id,piece_number,area,cad_x,cad_y,note,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [me.tenantId, id, i.drawing_id, v.pieceNumber, v.area, v.x, v.y, v.note || null, me.userId])).rows[0];
    return { body: { success: true, id: r.id }, status: 201 };
  });
}
/** ?mark= the mark to remove. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params, target = req.nextUrl.searchParams.get("mark") || ""; if (!isId(id) || !isId(target)) return answer({ error: "Mark not found." }, 404);
  return handle(req, ["qc:update_all", "qc:update_assigned"], async (c, me) => {
    await openInspection(c, me, id);
    if (!(await c.query("DELETE FROM qc_drawing_marks WHERE tenant_id=$1 AND inspection_id=$2 AND id=$3", [me.tenantId, id, target])).rowCount) throw new Refused("Mark not found.", 404);
    return { body: { success: true } };
  });
}
