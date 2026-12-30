import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, Refused } from "@/lib/api/handler";
import { byHeading, readExcel } from "@/lib/excel/read";
import { templateResponse } from "@/lib/excel/template";

export const dynamic = "force-dynamic";
const MAX = 1000, COLUMNS = { name: "Name", code: "Short code", email: "Email", phone: "Phone", address: "Delivery address" };
const same = (v: string) => v.toLowerCase().replace(/\s+/g, " ").trim();
type Row = { row: number; key: string; title: string; detail: string; status: "ready" | "skip" | "error"; note?: string; id?: string };

export const GET = (req: NextRequest) => handle(req, ["customers:manage"], async () => templateResponse({ sheet: "Customers", file: "customers-import.xlsx", lists: {}, example: ["Oakline Interiors", "OAKLINE", "orders@example.com", "+49 40 123456", "Hafenstrasse 1, Hamburg, Germany"],
  columns: [{ title: COLUMNS.name, width: 34, needed: true, note: "The customer's name, as you want it on orders and reports." }, { title: COLUMNS.code, width: 16, text: true, note: "A short code of your own. If you leave it empty, the app makes one from the name. It cannot be changed later." }, { title: COLUMNS.email, width: 32, note: "One email address." }, { title: COLUMNS.phone, width: 22, text: true, note: "With the country code." }, { title: COLUMNS.address, width: 52, note: "Where goods are shipped." }],
  hints: ["Customers that are already in the app are skipped and not changed."] }));

/** OAKLINE for Oakline Interiors, then OAKLINE2 when that is taken. */
function codeFor(name: string, used: Set<string>): string {
  const words = name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9 ]+/g, "").split(" ").filter(Boolean), base = ((words[0]?.length || 0) >= 4 ? words[0] : words.join("")).slice(0, 12), start = base.length >= 2 ? base : "CUSTOMER";
  for (let n = 1; ; n++) { const code = n === 1 ? start : `${start}${n}`; if (!used.has(code)) return code; }
}

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null), commit = form?.get("commit") === "true";
  return handle(req, ["customers:manage"], async (c, me) => {
    const file = await readExcel(form?.get("file")); if ("problem" in file) throw new Refused(file.problem);
    const { lines, missing } = byHeading(file.rows, COLUMNS, ["name"]); if (!lines) throw new Refused(`These columns are missing: ${missing!.join(", ")}. Use the template from this screen.`);
    if (!lines.length) throw new Refused("The sheet is empty."); if (lines.length > MAX) throw new Refused(`Import at most ${MAX.toLocaleString("en-IN")} customers at once.`);
    const here = (await c.query("SELECT name,code FROM customers WHERE tenant_id=$1", [me.tenantId])).rows as { name: string; code: string }[], names = new Map(here.map((x) => [same(x.name), x.code])), codes = new Map(here.map((x) => [x.code.toUpperCase(), x.name]));
    // Codes written in the sheet are kept free, so one the app makes never takes a code from a later row.
    const used = new Set([...codes.keys(), ...lines.map((l) => l.get("code").toUpperCase()).filter(Boolean)]), seenNames = new Set<string>(), seenCodes = new Set<string>(), ready: { row: Row; name: string; code: string; email: string; phone: string; address: string }[] = [];
    const rows = lines.map(({ row, get }): Row => {
      const name = get("name").replace(/\s+/g, " "), email = get("email"), phone = get("phone"), address = get("address"); let code = get("code").toUpperCase(); const errors: string[] = [], known = names.get(same(name)), owner = codes.get(code);
      if (name.length < 2 || name.length > 255) errors.push(name ? "The name must be 2 to 255 letters" : "The name is missing"); else if (seenNames.has(same(name))) errors.push("This name is in the sheet twice");
      if (code && (code.length < 2 || code.length > 50)) errors.push("The short code must be 2 to 50 letters"); else if (code && seenCodes.has(code)) errors.push("This short code is in the sheet twice"); else if (owner && same(owner) !== same(name)) errors.push(`The short code belongs to ${owner}`);
      if (email && !z.string().email().max(255).safeParse(email).success) errors.push("The email is not correct"); if (phone.length > 50) errors.push("The phone number is too long"); if (address.length > 1000) errors.push("The address is too long");
      if (name) seenNames.add(same(name)); if (code) seenCodes.add(code);
      const item: Row = { row, key: name || "No name", title: "", detail: [email, phone, address].filter(Boolean).join(" · ").slice(0, 300), status: "ready" };
      if (errors.length) return { ...item, title: code, status: "error", note: errors.join(". ") };
      if (known) return { ...item, title: known, status: "skip", note: "Already in the app" };
      const made = !code; if (made) { code = codeFor(name, used); used.add(code); }
      item.title = code; if (made) item.note = "Short code made from the name"; ready.push({ row: item, name, code, email, phone, address }); return item;
    });
    const save = commit && !rows.some((r) => r.status === "error") && ready.length > 0;
    if (save) {
      const added = (await c.query(`INSERT INTO customers (tenant_id,code,name,contact_email,phone,address,status) SELECT $1,code,name,nullif(email,''),nullif(phone,''),nullif(address,''),'active' FROM jsonb_to_recordset($2::jsonb) AS r(code text,name text,email text,phone text,address text) RETURNING id,code`,
        [me.tenantId, JSON.stringify(ready.map(({ row: _row, ...x }) => x))])).rows, byCode = new Map(added.map((x) => [x.code, x.id]));
      ready.forEach((x) => { x.row.id = byCode.get(x.code); });
    }
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    return { body: { rows, saved: save ? ready.length : 0, counts: { ready: count("ready"), skip: count("skip"), errors: count("error") } }, ...(save ? { audit: { action: "CUSTOMERS_IMPORTED", entityType: "company", entityId: me.tenantId, changes: { count: ready.length, customers: ready.map((x) => `${x.code}: ${x.name}`) } } } : {}) };
  });
}
