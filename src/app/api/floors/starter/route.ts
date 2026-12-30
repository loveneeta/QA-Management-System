import { NextRequest } from "next/server";
import { z } from "zod";
import { body, handle, Refused } from "@/lib/api/handler";
import { STARTER_FLOORS } from "@/lib/setup/floors";

export const dynamic = "force-dynamic";
const input = z.object({ codes: z.array(z.enum(STARTER_FLOORS.map((f) => f.code) as [string, ...string[]])).min(1).max(STARTER_FLOORS.length) }).strict();

/** Adds the chosen usual floors with their departments. Codes that already exist are left as they are. */
export const POST = (req: NextRequest) => handle(req, ["company:manage_floors"], async (c, me) => {
  const { codes } = await body(req, input, "Choose at least one floor."), added: string[] = [];
  for (const f of STARTER_FLOORS.filter((x) => codes.includes(x.code))) {
    const row = (await c.query("INSERT INTO factory_floors (tenant_id,name,code,description) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,code) DO NOTHING RETURNING id", [me.tenantId, f.name, f.code, f.description])).rows[0];
    if (!row) continue;
    added.push(f.name);
    for (const [code, name] of f.departments) await c.query("INSERT INTO factory_departments (tenant_id,floor_id,name,code) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,code) DO NOTHING", [me.tenantId, row.id, name, code]);
  }
  if (!added.length) throw new Refused("These floors are already there.", 409);
  return { body: { added }, status: 201, audit: { action: "FACTORY_FLOORS_STARTED", entityType: "company", entityId: me.tenantId, changes: { added } } };
});
