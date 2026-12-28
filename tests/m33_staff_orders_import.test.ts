import assert from "node:assert";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { excelDate } from "../src/lib/excel/read";
import { GET as staffTemplate, POST as staff } from "../src/app/api/users/import/route";
import { GET as customerTemplate, POST as customers } from "../src/app/api/customers/import/route";
import { GET as orderTemplate, POST as orders } from "../src/app/api/orders/import/route";

type Any = any;
async function run() {
  console.log("\n  M33 — STAFF, CUSTOMERS AND ORDERS FROM EXCEL\n"); let passed = 0, failed = 0;
  const check = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : e}`); failed++; } };
  const id = crypto.randomBytes(4).toString("hex"), hash = await hashPassword("M33-Test-Only-Pass!"), tenants: string[] = [], sessions: Record<string, string> = {}, ids: Record<string, string> = {}, one = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows[0];
  for (const n of ["a", "b"]) tenants.push((await one("INSERT INTO companies (code,name,domain,watermark_text,status) VALUES ($1,'M33 Tenant',$2,'M33','active') RETURNING id", [`M33${n}_${id}`, `m33${n}-${id}.test`])).id);
  for (const [n, role, t] of [["admin", "COMPANY_ADMIN", 0], ["manager", "QA_MANAGER", 0], ["inspector", "QA_INSPECTOR", 0], ["other", "COMPANY_ADMIN", 1]] as [string, string, number][]) {
    ids[n] = (await one("INSERT INTO users (email,password_hash,full_name,status,mfa_enabled) VALUES ($1,$2,$3,'active',false) RETURNING id", [`m33_${n}_${id}@test.internal`, hash, `M33 ${n}`])).id;
    await adminPool.query("INSERT INTO tenant_memberships (tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active')", [tenants[t], ids[n], role]); sessions[n] = (await createSession({ userId: ids[n], tenantId: tenants[t], roleId: role })).sessionId;
  }
  for (const t of tenants) { await adminPool.query("INSERT INTO factory_floors (tenant_id,name,code) VALUES ($1,'Assembly','ASSM'),($1,'Sanding and polishing','FINI')", [t]); await adminPool.query("INSERT INTO products (tenant_id,sku,name,status) VALUES ($1,'56100','Dining table','active'),($1,'55421-L','Coffee table','active'),($1,'OLD-1','Old chair','inactive')", [t]); }
  await adminPool.query("INSERT INTO customers (tenant_id,code,name) VALUES ($1,'OAK','Oak & Co'),($2,'SEC','Secret Buyer')", tenants);
  const request = (who: string, form?: FormData) => new NextRequest("http://localhost:3000/x", { method: form ? "POST" : "GET", ...(form ? { body: form } : {}), headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` } });
  const send = async (h: (r: NextRequest) => Promise<Response>, who: string, head: string[], rows: Any[][], commit = false, people = {}) => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Sheet"); ws.addRow(head); rows.forEach((r) => ws.addRow(r)); const form = new FormData(); form.set("file", new File([await wb.xlsx.writeBuffer() as BlobPart], "x.xlsx")); form.set("people", JSON.stringify(people)); if (commit) form.set("commit", "true");
    const r = await h(request(who, form)); return { status: r.status, body: (await r.json()) as Any };
  };
  const S = ["Full name", "Email", "Phone", "Role", "Floors"], mail = (n: string) => `m33_${n}_${id}@test.internal`, team = async (t = 0) => Number((await one("SELECT count(*) n FROM tenant_memberships WHERE tenant_id=$1", [tenants[t]])).n);
  const good = [["Ravi Meena", mail("Ravi"), 919876543210, "inspector", "Assembly, FINI"], ["Imran Khan", mail("imran"), null, "Production Supervisor", "Sanding and polishing"]];
  await check("Dates are read the way Excel and people write them", async () => {
    assert.deepStrictEqual(["46446", "28/02/2027", "2027-02-28", "28-2-2027", "31/02/2027", "02/28/2027", "soon"].map((v) => excelDate(v)), ["2027-02-28", "2027-02-28", "2027-02-28", "2027-02-28", null, null, null]);
  });
  await check("All templates open, and name only this company's own people and customers", async () => {
    for (const [h, sheet] of [[staffTemplate, "Staff"], [customerTemplate, "Customers"], [orderTemplate, "Orders"]] as [(r: NextRequest) => Promise<Response>, string][]) { const r = await h(request("admin")); assert.strictEqual(r.status, 200); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await r.arrayBuffer()); assert.strictEqual(wb.worksheets[0].name, sheet); const text = JSON.stringify(wb.getWorksheet("Lists")?.getSheetValues() || []); assert.ok(!text.includes("Secret Buyer") && !text.includes("Platform")); }
  });
  await check("The staff preview saves nothing; confirming adds them with role and floors, and no known password", async () => {
    const before = await team(), p = await send(staff, "admin", S, good); assert.strictEqual(p.status, 200, JSON.stringify(p.body)); assert.deepStrictEqual([p.body.counts.ready, p.body.saved, await team()], [2, 0, before]); assert.strictEqual((await adminPool.query("SELECT 1 FROM users WHERE email=$1", [mail("ravi")])).rowCount, 0);
    const r = await send(staff, "admin", S, good, true); assert.strictEqual(r.body.saved, 2, JSON.stringify(r.body)); assert.strictEqual(await team(), before + 2); const u = await one("SELECT u.id,u.phone,m.role_id,(SELECT count(*)::int FROM user_floor_assignments f WHERE f.user_id=u.id) floors FROM users u JOIN tenant_memberships m ON m.user_id=u.id WHERE u.email=$1", [mail("ravi")]);
    assert.deepStrictEqual([u.role_id, u.floors, u.phone], ["QA_INSPECTOR", 2, "919876543210"]); assert.ok(r.body.rows.every((x: Any) => x.id)); assert.ok(!/password/i.test(JSON.stringify(r.body)));
    assert.strictEqual((await adminPool.query("SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND action='USER_PROVISIONED'", [tenants[0]])).rowCount, 2); ids.imran = (await one("SELECT id FROM users WHERE email=$1", [mail("imran")])).id;
  });
  await check("People already in the team are left alone", async () => { const r = await send(staff, "admin", S, [["New Name", mail("manager"), null, "QA Inspector", ""]], true); assert.deepStrictEqual([r.body.counts.skip, r.body.saved], [1, 0]); assert.strictEqual((await one("SELECT role_id FROM tenant_memberships WHERE tenant_id=$1 AND user_id=$2", [tenants[0], ids.manager])).role_id, "QA_MANAGER"); });
  await check("One wrong row stops all staff, with a reason; nobody becomes platform administrator", async () => {
    const before = await team(), r = await send(staff, "admin", S, [["Fine Person", mail("fine"), null, "QA Inspector", ""], ["X Y", "not-an-email", null, "QA Inspector", ""], ["A B", mail("ab"), null, "Platform Super Admin", ""], ["C D", mail("cd"), null, "QA Inspector", "Roof"], ["Fine Again", mail("fine"), null, "QA Inspector", ""]], true);
    assert.deepStrictEqual([r.body.counts.errors, r.body.saved, await team()], [4, 0, before]); const notes = r.body.rows.map((x: Any) => x.note || ""); assert.match(notes[1], /email is not correct/); assert.match(notes[2], /not a role/); assert.match(notes[3], /no floor called "Roof"/); assert.match(notes[4], /twice/);
  });
  const C = ["Name", "Short code", "Email", "Phone", "Delivery address"], buyers = async (t = 0) => (await adminPool.query("SELECT code,name,contact_email e,phone p,address a FROM customers WHERE tenant_id=$1 ORDER BY code", [tenants[t]])).rows;
  await check("Customers: the preview saves nothing; confirming adds them, and makes short codes where none is given", async () => {
    const list = [["Harbour Home Store", null, "buy@example.com", 16175550100, "Boston, USA"], ["Harbour Lights", "", null, null, null], ["Third Buyer", "harbour2", null, null, null], ["oak & co", "NEW", null, null, null]];
    const p = await send(customers, "admin", C, list); assert.strictEqual(p.status, 200, JSON.stringify(p.body)); assert.deepStrictEqual([p.body.counts.ready, p.body.counts.skip, p.body.saved, (await buyers()).length], [3, 1, 0, 1]);
    const r = await send(customers, "admin", C, list, true); assert.strictEqual(r.body.saved, 3, JSON.stringify(r.body)); assert.deepStrictEqual((await buyers()).map((x) => `${x.code}=${x.name}`), ["HARBOUR=Harbour Home Store", "HARBOUR2=Third Buyer", "HARBOUR3=Harbour Lights", "OAK=Oak & Co"]);
    assert.deepStrictEqual((await buyers())[0], { code: "HARBOUR", name: "Harbour Home Store", e: "buy@example.com", p: "16175550100", a: "Boston, USA" }); assert.strictEqual((await buyers(1)).length, 1); assert.strictEqual((await send(customers, "admin", C, list, true)).body.saved, 0); assert.strictEqual((await buyers()).length, 4);
  });
  await check("Customers: one wrong row stops the file, with a reason", async () => {
    const r = await send(customers, "admin", C, [["Good One"], ["", "X1"], ["Bad Mail", null, "nope"], ["Good One", null], ["Wrong Code", "OAK"]], true); assert.deepStrictEqual([r.body.counts.errors, r.body.saved, (await buyers()).length], [4, 0, 4]);
    const notes = r.body.rows.map((x: Any) => x.note || ""); for (const [n, m] of [[1, /name is missing/], [2, /email is not correct/], [3, /twice/], [4, /belongs to Oak & Co/]] as [number, RegExp][]) assert.match(notes[n], m); assert.strictEqual((await send(customers, "inspector", C, [["Good One"]], true)).status, 403);
  });
  const O = ["Order number", "Customer", "Item number", "Quantity", "Dispatch date", "Priority", "Starts from", "Lot size", "Dispatched by", "Packing date"], count = async (t = 0) => Number((await one("SELECT count(*) n FROM production_orders WHERE tenant_id=$1", [tenants[t]])).n), due = new Date(Date.now() + 40 * 864e5), day = due.toISOString().slice(0, 10), indian = day.split("-").reverse().join("/");
  const list = [["po-1", "Oak & Co", 56100, 20, new Date(`${day}T00:00:00Z`), "Rush", "Assembly", null, "M33 admin", null], ["PO-2", "oak", "55421-l", 10, indian, null, null, null, "M33 admin", null], ["PO-2", null, 56100, 100, null, null, null, 40, null, null]];
  await check("The order preview asks for the people it needs and saves nothing", async () => {
    const r = await send(orders, "admin", O, list); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.deepStrictEqual([r.body.rows.length, r.body.counts.errors, await count()], [2, 2, 0]); assert.match(r.body.rows[0].note, /Choose who does assembly/); assert.deepStrictEqual(r.body.choose.map((c: Any) => c.stage).sort(), ["assembly_fit", "packing", "polishing"]); assert.strictEqual(r.body.choose.find((c: Any) => c.stage === "packing").value, ids.manager, "only one person can do it");
  });
  const people = () => ({ assembly_fit: ids.inspector, polishing: ids.inspector });
  await check("Confirming creates the orders with lines, lots, dates and people", async () => {
    const p = await send(orders, "admin", O, list, false, people()); assert.strictEqual(p.body.counts.ready, 2, JSON.stringify(p.body.rows)); assert.strictEqual(await count(), 0); assert.match(p.body.rows[0].note, /Planned: assembly/);
    const r = await send(orders, "admin", O, list, true, people()); assert.strictEqual(r.body.saved, 2, JSON.stringify(r.body.rows)); const a = await one("SELECT o.id,o.priority,o.status,c.name FROM production_orders o JOIN customers c ON c.id=o.customer_id WHERE o.tenant_id=$1 AND o.order_number='PO-1'", [tenants[0]]); assert.deepStrictEqual([a.priority, a.status, a.name], ["rush", "pending_inline_qc", "Oak & Co"]);
    const lines = (await adminPool.query("SELECT i.ordered_quantity q FROM production_order_items i JOIN production_orders o ON o.id=i.order_id WHERE o.tenant_id=$1 AND o.order_number='PO-2' ORDER BY 1", [tenants[0]])).rows.map((x) => x.q); assert.deepStrictEqual(lines, [10, 20, 40, 40]);
    const tasks = (await adminPool.query("SELECT t.stage,t.planned_date::text d,t.assigned_to w FROM production_stage_tasks t JOIN production_order_items i ON i.id=t.order_item_id WHERE i.order_id=$1 ORDER BY t.planned_date,t.stage", [a.id])).rows; assert.deepStrictEqual([tasks.length, tasks.at(-1).d, tasks.at(-1).w], [4, day, ids.admin]); assert.ok(tasks[0].d < tasks[1].d && tasks[1].d < tasks[2].d);
    assert.strictEqual((await one("SELECT entry_stage e FROM manufacturing_plans m JOIN production_order_items i ON i.id=m.order_item_id WHERE i.order_id=$1", [a.id])).e, "assembly");
  });
  await check("Sending the same file again adds nothing", async () => { const r = await send(orders, "admin", O, list, true, people()); assert.deepStrictEqual([r.body.counts.skip, r.body.saved, await count()], [2, 0, 2]); });
  await check("One wrong order stops the file and names the reason", async () => {
    const bad = (n: string, o: Any = {}) => [n, o.c ?? "Oak & Co", o.p ?? 56100, o.q ?? 5, o.d ?? indian, o.pr ?? null, null, null, o.by ?? "M33 admin", o.pack ?? null], after = new Date(due.getTime() + 9 * 864e5).toISOString().slice(0, 10);
    const r = await send(orders, "admin", O, [bad("B-0"), bad("B-1", { c: "Secret Buyer" }), bad("B-2", { p: "NOPE" }), bad("B-3", { q: 2.5 }), bad("B-4", { d: "soon" }), bad("B-5", { by: "M33 inspector" }), bad("B-6", { p: "OLD-1" }), bad("B-7", { pack: after }), bad("B-8"), bad("B-8", { c: "Someone else" })], true, people());
    assert.deepStrictEqual([r.body.counts.ready, r.body.counts.errors, r.body.saved, await count()], [1, 8, 0, 2], JSON.stringify(r.body.rows.map((x: Any) => x.note))); const note = (n: string) => r.body.rows.find((x: Any) => x.key === n).note;
    for (const [n, m] of [["B-1", /no customer called/], ["B-2", /no product NOPE/], ["B-3", /whole number/], ["B-4", /not a date/], ["B-5", /cannot do dispatch/], ["B-6", /no longer in use/], ["B-7", /follow production order/], ["B-8", /Customer is different/]] as [string, RegExp][]) assert.match(note(n), m, n);
  });
  await check("An order for a customer that is not in use is refused", async () => { await adminPool.query("UPDATE customers SET status='inactive' WHERE tenant_id=$1 AND code='HARBOUR'", [tenants[0]]); const r = await send(orders, "admin", O, [["Z-1", "harbour", 56100, 5, indian, null, null, null, "M33 admin", null]], false, people()); assert.match(r.body.rows[0].note, /not in use/); });
  await check("Only the right roles can import, and only into their own company", async () => {
    for (const w of ["inspector", "manager"]) { assert.strictEqual((await send(staff, w, S, good)).status, 403); assert.strictEqual((await send(orders, w, O, list)).status, 403); }
    assert.strictEqual((await send(orders, "other", O, list, true)).body.saved, 0); assert.strictEqual(await count(1), 0); assert.strictEqual((await send(staff, "admin", ["A"], [["b"]])).status, 400);
  });
  console.log(`\n  ${passed} passed, ${failed} failed\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
