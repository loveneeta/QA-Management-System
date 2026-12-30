import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, Refused } from "@/lib/api/handler";

const tool = z.object({ code: z.string().trim().min(1).max(50), name: z.string().trim().min(2).max(150), location: z.string().trim().max(150).nullable().optional(), intervalDays: z.number().int().min(1).max(3650) }).strict();

export const GET = (req: NextRequest) => handle(req, ["qc:read_all", "qc:read_assigned", "reports:view_all"], async (c, me) => {
  const tools = (await c.query(`SELECT t.id,t.code,t.name,t.location,t.interval_days,t.status,k.calibrated_on::text,k.due_on::text,k.result,
      CASE WHEN t.status='retired' THEN 'retired' WHEN k.id IS NULL THEN 'never' WHEN k.result='fail' THEN 'failed' WHEN k.due_on<current_date THEN 'overdue' WHEN k.due_on<=current_date+30 THEN 'soon' ELSE 'ok' END state
    FROM measuring_tools t LEFT JOIN LATERAL (SELECT * FROM tool_calibrations x WHERE x.tenant_id=t.tenant_id AND x.tool_id=t.id ORDER BY x.calibrated_on DESC,x.created_at DESC LIMIT 1) k ON true
    WHERE t.tenant_id=$1 ORDER BY t.status,k.due_on NULLS FIRST,t.code LIMIT 1000`, [me.tenantId])).rows;
  const history = (await c.query("SELECT id,tool_id,calibrated_on::text,due_on::text,result,done_by,certificate_no,notes FROM tool_calibrations WHERE tenant_id=$1 ORDER BY calibrated_on DESC,created_at DESC LIMIT 2000", [me.tenantId])).rows;
  return { body: { tools, history, canManage: me.can("tools:manage") } };
}, { needsOperations: true });

export const POST = (req: NextRequest) => handle(req, ["tools:manage"], async (c, me) => {
  const v = await body(req, tool, "Enter a tool number, a name and how often it is calibrated.");
  const row = (await c.query("INSERT INTO measuring_tools(tenant_id,code,name,location,interval_days,created_by) VALUES($1,upper($2),$3,$4,$5,$6) ON CONFLICT (tenant_id,code) DO NOTHING RETURNING id", [me.tenantId, v.code, v.name, v.location || null, v.intervalDays, me.userId])).rows[0];
  if (!row) throw new Refused("A tool with this number already exists.", 409);
  return { body: row, status: 201, audit: { action: "MEASURING_TOOL_ADDED", entityType: "measuring_tool", entityId: row.id, changes: v } };
}, { needsOperations: true });
