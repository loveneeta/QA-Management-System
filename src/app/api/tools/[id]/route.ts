import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, isId, Refused } from "@/lib/api/handler";

type Ctx = { params: Promise<{ id: string }> };
const tool = z.object({ name: z.string().trim().min(2).max(150), location: z.string().trim().max(150).nullable().optional(), intervalDays: z.number().int().min(1).max(3650), active: z.boolean() }).strict();
const check = z.object({ calibratedOn: z.string().date(), dueOn: z.string().date().nullable().optional(), result: z.enum(["pass", "fail"]), doneBy: z.string().trim().min(2).max(150), certificateNo: z.string().trim().max(100).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional() }).strict();

export const PATCH = async (req: NextRequest, { params }: Ctx) => { const { id } = await params; return handle(req, ["tools:manage"], async (c, me) => {
  const v = await body(req, tool, "Enter a name and how often it is calibrated.");
  const row = isId(id) && (await c.query("UPDATE measuring_tools SET name=$3,location=$4,interval_days=$5,status=$6,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING id", [me.tenantId, id, v.name, v.location || null, v.intervalDays, v.active ? "active" : "retired"])).rows[0];
  if (!row) throw new Refused("Tool not found.", 404);
  return { body: { success: true }, audit: { action: "MEASURING_TOOL_UPDATED", entityType: "measuring_tool", entityId: id, changes: v } };
}, { needsOperations: true }); };

/** Records a calibration. Certificates are evidence, so a mistake is corrected by recording it again. */
export const POST = async (req: NextRequest, { params }: Ctx) => { const { id } = await params; return handle(req, ["tools:manage"], async (c, me) => {
  const v = await body(req, check, "Enter the calibration date, the result and who did it.");
  const t = isId(id) && (await c.query("SELECT interval_days,$3::date>current_date future FROM measuring_tools WHERE tenant_id=$1 AND id=$2", [me.tenantId, id, v.calibratedOn])).rows[0];
  if (!t) throw new Refused("Tool not found.", 404);
  if (t.future) throw new Refused("The calibration date is in the future.");
  if (v.dueOn && v.dueOn <= v.calibratedOn) throw new Refused("The next date must be after the calibration date.");
  const row = (await c.query("INSERT INTO tool_calibrations(tenant_id,tool_id,calibrated_on,due_on,result,done_by,certificate_no,notes,created_by) VALUES($1,$2,$3,coalesce($4::date,$3::date+$5::int),$6,$7,$8,$9,$10) RETURNING id,due_on::text", [me.tenantId, id, v.calibratedOn, v.dueOn || null, t.interval_days, v.result, v.doneBy, v.certificateNo || null, v.notes || null, me.userId])).rows[0];
  return { body: row, status: 201, audit: { action: "TOOL_CALIBRATED", entityType: "measuring_tool", entityId: id, changes: v } };
}, { needsOperations: true }); };
