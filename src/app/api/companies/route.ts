import { NextRequest } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { answer } from "@/lib/api/handler";
import { recordAuditEvent } from "@/lib/audit";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { platformAdmin } from "@/lib/auth/platform";

const input = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/), name: z.string().trim().min(2).max(255), storageMb: z.number().int().min(100).max(10_000_000).default(5120),
  adminName: z.string().trim().min(2).max(100), adminEmail: z.string().trim().email().max(255), adminPassword: z.string().max(200) }).strict();

export async function GET(req: NextRequest) {
  if (!(await platformAdmin(req))) return answer({ error: "Only the platform administrator can open this." }, 403);
  const q = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 100);
  const rows = (await adminPool.query(`SELECT c.id,c.code,c.name,c.status,c.storage_allocation_mb storage_mb,c.created_at,
      (SELECT count(*)::int FROM tenant_memberships m WHERE m.tenant_id=c.id AND m.status='active') people,
      (SELECT coalesce(sum(e.file_size_bytes),0)::float FROM qc_evidence e WHERE e.tenant_id=c.id) used_bytes
    FROM companies c WHERE $1='' OR concat_ws(' ',c.code,c.name) ILIKE $2 ESCAPE '\\' ORDER BY c.name,c.code LIMIT 201`, [q, `%${q.replace(/[\\%_]/g, "\\$&")}%`])).rows;
  return answer({ companies: rows.slice(0, 200), hasMore: rows.length > 200 });
}

/** Adds a company together with its first administrator, so nobody else has to be let in first. */
export async function POST(req: NextRequest) {
  const me = await platformAdmin(req); if (!me) return answer({ error: "Only the platform administrator can add a company." }, 403);
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return answer({ error: "Fill in every box. The code may use letters, numbers, - and _." }, 400);
  const v = parsed.data, problem = passwordProblem(v.adminPassword, v.adminEmail); if (problem) return answer({ error: problem }, 400);
  const hash = await hashPassword(v.adminPassword), c = await adminPool.connect(); let id = "", userId = "";
  try {
    await c.query("BEGIN"); await c.query("SELECT set_config('app.is_super_admin','true',true)");
    if ((await c.query("SELECT 1 FROM companies WHERE upper(code)=upper($1)", [v.code])).rowCount) { await c.query("ROLLBACK"); return answer({ error: "Another company already uses this code." }, 409); }
    // An existing account keeps its own password, so it must be added by its new company's admin instead.
    if ((await c.query("SELECT 1 FROM users WHERE lower(email)=lower($1)", [v.adminEmail])).rowCount) { await c.query("ROLLBACK"); return answer({ error: "This email already has an account. Use another email for the first admin." }, 409); }
    id = (await c.query("INSERT INTO companies(code,name,watermark_text,storage_allocation_mb,status) VALUES($1,$2,$3,$4,'active') RETURNING id", [v.code.toUpperCase(), v.name, v.name.slice(0, 100), v.storageMb])).rows[0].id;
    userId = (await c.query("INSERT INTO users(email,password_hash,full_name,status) VALUES(lower($1),$2,$3,'active') RETURNING id", [v.adminEmail, hash, v.adminName])).rows[0].id;
    await c.query("INSERT INTO tenant_memberships(tenant_id,user_id,role_id,status) VALUES($1,$2,'COMPANY_ADMIN','active')", [id, userId]);
    await c.query("COMMIT");
  } catch (error) { await c.query("ROLLBACK").catch(() => {}); console.error("Company not created:", error); return answer({ error: "The company was not added. Try again." }, 500); } finally { c.release(); }
  await recordAuditEvent({ tenantId: id, userId: me.userId, actorRole: me.roleId, action: "COMPANY_CREATED", entityType: "company", entityId: id, changes: { code: v.code.toUpperCase(), name: v.name } });
  // Reminds the new admin to choose a password only they know.
  await recordAuditEvent({ tenantId: id, userId: me.userId, actorRole: me.roleId, action: "USER_PROVISIONED", entityType: "user", entityId: userId, changes: { roleId: "COMPANY_ADMIN" } });
  return answer({ success: true, id }, 201);
}
