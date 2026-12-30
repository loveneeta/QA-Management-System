import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { homeTasks } from "../src/lib/operations/home-tasks";
import { GET as list, POST as create, PATCH as move } from "../src/app/api/complaints/route";
import { POST as say } from "../src/app/api/complaints/comments/route";
import { GET as record } from "../src/app/api/quality/cases/[id]/route";
import { POST as addPhoto } from "../src/app/api/quality/cases/[id]/evidence/route";
import { GET as photoView } from "../src/app/api/complaints/evidence/[id]/view/route";
import { GET as work } from "../src/app/api/operations/route";

type Any = any;
const PASSWORD = "M24-Test-Only-Pass!";
async function run() {
  console.log("\n  M24 — COMPLAINTS FROM REPORT TO CLOSE\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await client.query(sql, v)).rows[0].id as string;
  let tenant = "", department = "";
  const ids: Record<string, string> = {}, s: Record<string, string> = {};
  const people = { manager: "QA_MANAGER", manager2: "QA_MANAGER", owner: "PRODUCTION_SUPERVISOR", reporter: "EMPLOYEE_REPORTER", stranger: "QA_INSPECTOR", auditor: "AUDITOR" };
  try {
    const hash = await hashPassword(PASSWORD);
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M24 Tenant', $2, 'M24', 'active') RETURNING id`, [`M24_${runId}`, `m24-${runId}.test`]);
    for (const [name, role] of Object.entries(people)) { ids[name] = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m24_${name}_${runId}@test.internal`, hash, `M24 ${name}`]);
      await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[name], role]); }
    department = await one(`INSERT INTO factory_departments (tenant_id, code, name) VALUES ($1, 'ASM', 'Assembly') RETURNING id`, [tenant]);
    const cat = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'C', 'Chairs') RETURNING id`, [tenant]);
    const product = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, 'CH-24', 'Oak chair', 'active') RETURNING id`, [tenant, cat]);
    const order = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, 'PO-24', 'in_production', CURRENT_DATE + 9) RETURNING id`, [tenant]);
    await client.query(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 10, 'in_production')`, [tenant, order, product]);
    await client.query("COMMIT;");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  for (const [name, role] of Object.entries(people)) s[name] = (await createSession({ userId: ids[name], tenantId: tenant, roleId: role })).sessionId;
  const rq = (path: string, who: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const at = (id: string) => ({ params: Promise.resolve({ id }) });
  const photo = `data:image/jpeg;base64,${(await sharp({ create: { width: 640, height: 480, channels: 3, background: "#a66" } }).jpeg().toBuffer()).toString("base64")}`;
  const report = async (title = "Loose leg: Oak chair") => { const r = await create(rq("/api/complaints", "reporter", "POST", { title, description: "Front left leg moves", order: "PO-24", sku: "CH-24", defectCode: "STD-STRUCTURE", photos: [photo] })); assert.strictEqual(r.status, 201, JSON.stringify(await r.clone().json())); return (await r.json()).complaint.id as string; };
  const step = async (who: string, id: string, status: string, extra = {}) => { const r = await move(rq("/api/complaints", who, "PATCH", { id, status, ...extra })); return { status: r.status, error: ((await r.json()) as Any).error as string }; };
  const open = async (who: string, id: string) => { const r = await record(rq(`/api/quality/cases/${id}`, who), at(id)); return { status: r.status, body: (await r.json()) as Any }; };
  const told = async (who: string, id: string) => (await adminPool.query("SELECT message FROM quality_notifications WHERE user_id=$1 AND case_id=$2 ORDER BY created_at", [ids[who], id])).rows.map((x) => x.message as string);
  const day = async (n: number) => (await adminPool.query("SELECT (current_date + $1::int)::text d", [n])).rows[0].d as string;
  const assign = async (extra = {}) => ({ ownerId: ids.owner, departmentId: department, dueDate: await day(3), ...extra });
  let id = "";

  await check("A report reaches the managers, not the reporter, and shows as work to review", async () => {
    id = await report();
    assert.strictEqual((await told("manager", id)).length, 1); assert.strictEqual((await told("reporter", id)).length, 0);
    const tasks = homeTasks(await (await work(rq("/api/operations?view=tasks", "manager"))).json());
    assert.ok(tasks.some((t) => t.kind === "Complaint to review" && t.href === `/complaints/${id}`));
  });
  await check("Accepting needs an owner who can do the work, a department and a due date that has not passed", async () => {
    assert.strictEqual((await step("manager", id, "assigned")).status, 400);
    assert.match((await step("manager", id, "assigned", await assign({ dueDate: await day(-1) }))).error, /already passed/);
    assert.strictEqual((await step("manager", id, "assigned", await assign({ ownerId: ids.auditor }))).status, 400);
    assert.strictEqual((await step("reporter", id, "assigned", await assign())).status, 403);
    assert.strictEqual((await step("manager", id, "assigned", await assign({ note: "Check all four legs" }))).status, 200);
    assert.match((await told("owner", id))[0], /asked to fix "Loose leg/); assert.match((await told("reporter", id))[0], /being fixed/);
  });
  await check("The owner starts, photographs and finishes the fix; other people cannot", async () => {
    assert.strictEqual((await step("stranger", id, "in_progress")).status, 404); assert.strictEqual((await open("stranger", id)).status, 404);
    assert.strictEqual((await step("reporter", id, "in_progress")).status, 403);
    assert.strictEqual((await step("owner", id, "in_progress")).status, 200);
    assert.strictEqual((await step("owner", id, "awaiting_qc")).status, 400, "must say what was done");
    const upload = (who: string, category = "after") => addPhoto(rq(`/api/quality/cases/${id}/evidence`, who, "POST", { category, photo }), at(id));
    assert.strictEqual((await upload("reporter")).status, 404); assert.strictEqual((await upload("owner", "before")).status, 404);
    const saved = await upload("owner"); assert.strictEqual(saved.status, 201);
    const eid = (await saved.json()).id;
    for (const v of ["", "?variant=thumb"]) assert.strictEqual((await photoView(rq(`/api/complaints/evidence/${eid}/view${v}`, "reporter"), at(eid))).status, 200);
    assert.strictEqual((await step("owner", id, "awaiting_qc", { correctiveAction: "Re-glued the joint" })).status, 200);
    assert.ok((await told("manager", id)).some((m) => /ready to check/.test(m)));
  });
  await check("The owner cannot close it; a manager can send it back with a reason, then sign it off", async () => {
    const close = { effectiveness: "Leg is firm", password: PASSWORD };
    assert.strictEqual((await step("owner", id, "closed", close)).status, 403);
    assert.strictEqual((await step("manager", id, "in_progress")).status, 400);
    assert.strictEqual((await step("manager", id, "in_progress", { note: "Still loose" })).status, 200);
    assert.strictEqual((await step("owner", id, "awaiting_qc", { correctiveAction: "New bolt fitted" })).status, 200);
    assert.strictEqual((await step("manager", id, "closed", { effectiveness: "Leg is firm" })).status, 400, "unsigned");
    assert.notStrictEqual((await step("manager", id, "closed", { ...close, password: "wrong" })).status, 200);
    assert.strictEqual((await step("manager", id, "closed", close)).status, 200);
  });
  await check("The reporter can follow every step and read the reasons, but not the audit view", async () => {
    const { body } = await open("reporter", id);
    assert.strictEqual(body.events, null);
    const text = body.timeline.map((t: Any) => t.text).join("|");
    for (const words of ["Check all four legs", "Still loose", "New bolt fitted", "Leg is firm"]) assert.ok(text.includes(words), words);
  });
  await check("The reporter can reopen with a reason, and an overdue date must be replaced", async () => {
    assert.strictEqual((await step("stranger", id, "reopened", { note: "x x x" })).status, 404);
    assert.strictEqual((await step("reporter", id, "reopened")).status, 400);
    assert.strictEqual((await step("reporter", id, "reopened", { note: "Loose again" })).status, 200);
    const { record: r } = (await open("manager", id)).body;
    assert.strictEqual(r.due_date, null, "old due date is cleared"); assert.strictEqual(r.overdue, false);
  });
  await check("Whoever recorded the fix cannot sign it off; another manager can", async () => {
    const mine = await report("Own fix");
    await step("manager", mine, "assigned", await assign());
    assert.strictEqual((await step("manager", mine, "awaiting_qc", { correctiveAction: "Fixed on behalf" })).status, 200);
    const close = { effectiveness: "Looks right", password: PASSWORD };
    assert.strictEqual((await step("manager", mine, "closed", close)).status, 400);
    assert.strictEqual((await step("manager2", mine, "closed", close)).status, 200);
  });
  await check("Closing without a fix needs a reason and a signature, and the reporter is told", async () => {
    const dup = await report("Duplicate");
    assert.strictEqual((await step("manager", dup, "closed", { password: PASSWORD })).status, 400);
    assert.strictEqual((await step("manager", dup, "closed", { effectiveness: "Same as the last one" })).status, 400);
    assert.strictEqual((await step("manager", dup, "closed", { effectiveness: "Same as the last one", password: PASSWORD })).status, 200);
    assert.match((await told("reporter", dup)).at(-1)!, /without action/);
  });
  await check("Messages reach the others on the complaint; auditors and strangers cannot write", async () => {
    const q = await report("Question");
    const write = async (who: string) => (await say(rq("/api/complaints/comments", who, "POST", { id: q, comment: "Which chair?" }))).status;
    assert.strictEqual(await write("manager"), 201); assert.strictEqual(await write("reporter"), 201);
    assert.strictEqual(await write("auditor"), 404); assert.strictEqual(await write("stranger"), 404);
    assert.ok((await told("reporter", q)).some((m) => m.includes("Which chair?"))); assert.ok((await told("manager2", q)).length >= 2);
  });
  await check("Search finds a complaint by reference, product name, SKU and order", async () => {
    for (const q of [`C-${id.slice(0, 8).toUpperCase()}`, "oak chair", "CH-24", "PO-24"]) { const { cases } = await (await list(rq(`/api/complaints?view=board&search=${encodeURIComponent(q)}`, "manager"))).json(); assert.ok(cases.some((c: Any) => c.id === id), q); }
    const { cases } = await (await list(rq("/api/complaints?view=board", "stranger"))).json(); assert.strictEqual(cases.length, 0);
  });
  console.log(`\n  M24 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
