import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { adminPool } from "@/db";
import { answer, handle, Refused, type Caller } from "@/lib/api/handler";
import { recordAuditEvent } from "@/lib/audit";
import { addMember, MemberError } from "@/lib/auth/add-member";
import { hashPassword } from "@/lib/auth/password";
import { NOT_FOR_PEOPLE, ROLE_DEFINITIONS } from "@/lib/auth/roles";
import { byHeading, readExcel } from "@/lib/excel/read";
import { templateResponse } from "@/lib/excel/template";
import { NOT_READY } from "@/lib/operations/ready";
import { scopeReady } from "@/lib/scope/ready";

export const dynamic = "force-dynamic";
const MAX_PEOPLE = 300, COLUMNS = { name: "Full name", email: "Email", phone: "Phone", role: "Role", floors: "Floors" };
const ROLES = Object.values(ROLE_DEFINITIONS).filter((r) => r.id !== "PLATFORM_SUPER_ADMIN" && !NOT_FOR_PEOPLE.includes(r.id));
/** What people write when they do not use the list. */
const SHORT: Record<string, string> = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR", staff: "PRODUCTION_STAFF", worker: "PRODUCTION_STAFF", auditor: "AUDITOR" };
const plain = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
type Row = { row: number; key: string; title: string; detail: string; status: "ready" | "skip" | "error"; note?: string; id?: string };

export const GET = (req: NextRequest) => handle(req, ["company:manage_users"], async (c, me) => {
  const floors = (await c.query("SELECT name FROM factory_floors WHERE tenant_id=$1 AND status='active' ORDER BY name", [me.tenantId])).rows.map((f) => f.name as string);
  return templateResponse({ sheet: "Staff", file: "staff-import.xlsx", example: ["Ravi Meena", "ravi@example.com", "+91 98765 43210", "QA Inspector", floors[0] || "Assembly"], lists: { Roles: ROLES.map((r) => r.name), Floors: floors },
    columns: [{ title: COLUMNS.name, width: 28, needed: true, note: "The name shown on inspections and reports." }, { title: COLUMNS.email, width: 32, needed: true, note: "Their own email. They sign in with it, so two people cannot share one." }, { title: COLUMNS.phone, width: 20, text: true, note: "With the country code." },
      { title: COLUMNS.role, width: 24, needed: true, list: "Roles", note: "Choose from the list." }, { title: COLUMNS.floors, width: 36, list: "Floors", note: "Where they work. Put a comma between several floors. A supervisor needs at least one." }],
    hints: ["Do not write passwords here. After the import you give each person a link to choose their own."] });
});

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null), commit = form?.get("commit") === "true"; let caller: Caller | null = null, added: { id: string; row: Row; roleId: string }[] = [];
  const response = await handle(req, ["company:manage_users"], async (c, me) => {
    caller = me; const file = await readExcel(form?.get("file")); if ("problem" in file) throw new Refused(file.problem);
    const { lines, missing } = byHeading(file.rows, COLUMNS, ["name", "email", "role"]); if (!lines) throw new Refused(`These columns are missing: ${missing!.join(", ")}. Use the template from this screen.`);
    if (!lines.length) throw new Refused("The sheet is empty."); if (lines.length > MAX_PEOPLE) throw new Refused(`Add at most ${MAX_PEOPLE} people at once.`);
    const floors = (await c.query("SELECT id,name,code FROM factory_floors WHERE tenant_id=$1 AND status='active'", [me.tenantId])).rows, ready = await scopeReady(c), seen = new Set<string>();
    const members = new Map((await c.query("SELECT lower(u.email) email,m.status FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1", [me.tenantId])).rows.map((m) => [m.email as string, m.status as string]));
    const checked = lines.map(({ row, get }) => {
      const fullName = get("name"), email = get("email").toLowerCase(), phone = get("phone"), role = ROLES.find((r) => plain(r.name) === plain(get("role")) || plain(r.id) === plain(get("role")) || r.id === SHORT[plain(get("role"))]), errors: string[] = [], floorIds: string[] = [], places: string[] = [];
      if (fullName.length < 2 || fullName.length > 100) errors.push("Write the full name"); if (!z.string().email().max(255).safeParse(email).success) errors.push(email ? "The email is not correct" : "The email is missing"); else if (seen.has(email)) errors.push("This email is in the sheet twice");
      seen.add(email); if (!role) errors.push(get("role") ? `"${get("role").slice(0, 40)}" is not a role. Use one from the list` : "Choose a role"); if (phone.length > 50) errors.push("The phone number is too long"); if (role?.id === "PRODUCTION_STAFF" && !ready) errors.push(NOT_READY);
      for (const part of get("floors").split(/[,;\n]/).map((v) => v.trim()).filter(Boolean)) { const f = floors.find((x) => plain(x.name) === plain(part) || plain(x.code) === plain(part)); if (!f) errors.push(`There is no floor called "${part.slice(0, 40)}"`); else if (!floorIds.includes(f.id)) { floorIds.push(f.id); places.push(f.name); } }
      const was = members.get(email), item: Row = { row, key: email, title: fullName || email, detail: [role?.name, places.join(", ")].filter(Boolean).join(" · "), status: "ready" };
      // Someone who is already here is never changed by a sheet.
      if (was && !errors.length) { item.status = "skip"; item.note = was === "active" ? "Already in your team" : "Switched off earlier. Switch them on under Edit member"; }
      else if (errors.length) { item.status = "error"; item.note = errors.join(". "); }
      else if (role!.id === "PRODUCTION_SUPERVISOR" && !floorIds.length) item.note = "No floor, so they will see no inspections"; else if (role!.id === "COMPANY_ADMIN") item.note = "Can manage everything in the company";
      return { item, email, fullName, phone, roleId: role?.id || "", floorIds };
    });
    if (checked.some((x) => x.item.status === "ready")) {
      // Nobody ever knows this password: each person chooses their own through a link.
      const hash = await hashPassword(crypto.randomBytes(32).toString("base64url")), admin = await adminPool.connect(); let done = false;
      try {
        await admin.query("BEGIN"); await admin.query("SELECT set_config('app.is_super_admin','true',true)");
        for (const p of checked.filter((x) => x.item.status === "ready")) {
          await admin.query("SAVEPOINT person");
          try { const id = await addMember(admin, me.tenantId, { email: p.email, fullName: p.fullName, phone: p.phone || undefined, roleId: p.roleId, floorIds: p.floorIds, passwordHash: async () => hash }, me.isSuperAdmin); added.push({ id, row: p.item, roleId: p.roleId }); }
          catch (e) { if (!(e instanceof MemberError)) throw e; await admin.query("ROLLBACK TO SAVEPOINT person"); p.item.status = "error"; p.item.note = e.status === 403 ? "This account cannot be added" : e.message; }
        }
        // The preview does everything the import does, then takes it back, so both always agree.
        done = commit && !checked.some((x) => x.item.status === "error"); await admin.query(done ? "COMMIT" : "ROLLBACK");
      } catch (e) { await admin.query("ROLLBACK").catch(() => {}); throw e; } finally { admin.release(); }
      if (done) added.forEach((x) => { x.row.id = x.id; }); else added = [];
    }
    const rows = checked.map((x) => x.item), count = (s: string) => rows.filter((r) => r.status === s).length;
    return { body: { rows, saved: added.length, counts: { ready: count("ready"), skip: count("skip"), errors: count("error") } } };
  });
  if (response.ok && caller) for (const x of added) await recordAuditEvent({ tenantId: (caller as Caller).tenantId, userId: (caller as Caller).userId, actorRole: (caller as Caller).roleId, action: "USER_PROVISIONED", entityType: "user", entityId: x.id, changes: { email: x.row.key, fullName: x.row.title, roleId: x.roleId, from: "Excel" } });
  return response ?? answer({ error: "This did not work. Try again." }, 500);
}
