import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { suggestedChecks } from "../src/lib/qc/checklist";
import { GET as setup } from "../src/app/api/company/setup/route";
import { POST as addCustomer } from "../src/app/api/customers/route";
import { PATCH as editFloor } from "../src/app/api/floors/[id]/route";
import { GET as floors } from "../src/app/api/floors/route";
import { POST as starter } from "../src/app/api/floors/starter/route";
import { POST as addCategory } from "../src/app/api/categories/route";
import { POST as addOrder } from "../src/app/api/orders/route";
import { POST as addProduct } from "../src/app/api/products/route";
import { POST as approveList } from "../src/app/api/qc/checklist-templates/route";
import { POST as discard } from "../src/app/api/qc/inspections/[id]/discard/route";
import { POST as startInspection } from "../src/app/api/qc/inspections/route";

type Any = any;
async function run() {
  console.log("\n  M31 — COMPANY SETUP AND FLOORS\n"); let passed = 0, failed = 0;
  const check = async (name: string, fn: () => Promise<void>) => { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : e}`); failed++; } };
  const run = crypto.randomBytes(4).toString("hex"), ids: Record<string, string> = {}, sessions: Record<string, string> = {}, tenants: string[] = [];
  const people = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR" }, hash = await hashPassword("M31-Test-Only-Pass!");
  for (const n of ["a", "b"]) tenants.push((await adminPool.query("INSERT INTO companies (code,name,domain,watermark_text,status) VALUES ($1,'M31 Tenant',$2,'M31','active') RETURNING id", [`M31${n}_${run}`, `m31${n}-${run}.test`])).rows[0].id);
  for (const [n, r, t] of [...Object.entries(people).map(([n, r]) => [n, r, tenants[0]]), ["other", "COMPANY_ADMIN", tenants[1]]]) {
    ids[n] = (await adminPool.query("INSERT INTO users (email,password_hash,full_name,status,mfa_enabled) VALUES ($1,$2,$3,'active',false) RETURNING id", [`m31_${n}_${run}@test.internal`, hash, `M31 ${n}`])).rows[0].id;
    await adminPool.query("INSERT INTO tenant_memberships (tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,'active')", [t, ids[n], r]); sessions[n] = (await createSession({ userId: ids[n], tenantId: t, roleId: r })).sessionId;
  }
  const call = async (h: (r: NextRequest, c: Any) => Promise<Response>, who: string, method = "GET", body?: unknown, id = "") => { const r = await h(new NextRequest("http://localhost:3000/x", { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id }) }); return { status: r.status, body: (await r.json()) as Any }; };
  const step = async (id: string) => (await call(setup, "admin")).body.steps.find((s: Any) => s.id === id), day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const list = async () => (await call(floors, "admin")).body.floors as Any[]; let order = "", line = "", category = "";
  await check("A new company sees what is missing; inspectors and supervisors do not", async () => {
    const r = await call(setup, "admin"); assert.strictEqual(r.status, 200); assert.deepStrictEqual(r.body.steps.filter((s: Any) => s.done && s.id !== "email").map((s: Any) => s.id), []);
    for (const w of ["inspector", "supervisor"]) assert.strictEqual((await call(setup, w)).status, 403); assert.strictEqual((await call(setup, "manager")).status, 200);
    assert.match((await step("people")).detail, /1 supervisor has no floor/);
  });
  await check("Usual floors are added once, with departments, only by an admin and only in one company", async () => {
    assert.strictEqual((await call(starter, "manager", "POST", { codes: ["ASSM"] })).status, 403); assert.strictEqual((await call(starter, "admin", "POST", { codes: ["NOPE"] })).status, 400);
    assert.strictEqual((await call(starter, "admin", "POST", { codes: ["ASSM", "FINI"] })).status, 201); assert.strictEqual((await call(starter, "admin", "POST", { codes: ["ASSM"] })).status, 409);
    const l = await list(); assert.deepStrictEqual(l.map((f) => f.code).sort(), ["ASSM", "FINI"]); assert.strictEqual(l.find((f) => f.code === "FINI").departments.length, 2); assert.strictEqual((await call(floors, "other")).body.floors.length, 0); assert.strictEqual((await step("floors")).done, true);
  });
  await check("An inspection without a chosen floor takes the inspector's only floor, then the line's last one", async () => {
    const l = await list(), a = l.find((x) => x.code === "ASSM").id, f = l.find((x) => x.code === "FINI").id;
    category = (await call(addCategory, "admin", "POST", { name: "Dining tables", code: "DIN" })).body.category.id; const customer = (await call(addCustomer, "admin", "POST", { code: "C1", name: "Oak Export" })).body.customer.id;
    const product = (await call(addProduct, "admin", "POST", { sku: "T-31", name: "Table", categoryId: category, lengthMm: 1800, widthMm: 900, heightMm: 760, toleranceMm: 2 })).body.product.id;
    const o = await call(addOrder, "admin", "POST", { customerId: customer, orderNumber: "PO-31", targetDispatchDate: day(30), stageDates: { assembly_fit: day(5), polishing: day(10), packing: day(20), dispatch: day(30) }, stageAssignees: { assembly_fit: ids.inspector, polishing: ids.inspector, packing: ids.manager, dispatch: ids.supervisor }, items: [{ productId: product, orderedQuantity: 10, routing: { sourcing: "in_house", entryStage: "assembly" } }] });
    assert.strictEqual(o.status, 201, JSON.stringify(o.body)); order = o.body.order.id; line = (await adminPool.query("SELECT id FROM production_order_items WHERE order_id=$1", [order])).rows[0].id; await adminPool.query("DELETE FROM manufacturing_plans WHERE order_item_id=$1", [line]);
    await adminPool.query("INSERT INTO user_floor_assignments (tenant_id,user_id,floor_id) VALUES ($1,$2,$3),($1,$4,$3)", [tenants[0], ids.inspector, a, ids.supervisor]);
    const start = async () => { const r = await call(startInspection, "inspector", "POST", { stage: "inline", orderId: order, orderItemId: line }); assert.ok(r.status < 300, JSON.stringify(r.body)); return (await adminPool.query("SELECT id,floor_id FROM qc_inspections WHERE id=$1", [r.body.inspection.id])).rows[0]; };
    const first = await start(); assert.strictEqual(first.floor_id, a, "the inspector's only floor");
    await adminPool.query("UPDATE qc_inspections SET floor_id=$2 WHERE id=$1", [first.id, f]); assert.strictEqual((await call(discard, "inspector", "POST", { reason: "Wrong line chosen" }, first.id)).status, 200);
    assert.strictEqual((await start()).floor_id, f, "the line's last floor"); assert.match((await step("people")).detail, /are there/);
  });
  await check("A floor with open work cannot be switched off; an empty one can, and is no longer offered for work", async () => {
    const l = await list(), busy = l.find((f) => f.open_inspections > 0), free = l.find((f) => !f.open_inspections); assert.deepStrictEqual(l.find((x) => x.code === "ASSM").people, ["M31 inspector", "M31 supervisor"]);
    const off = (f: Any, who = "admin") => call(editFloor, who, "PATCH", { name: f.name, code: f.code, status: "inactive" }, f.id);
    assert.strictEqual((await off(busy)).status, 409); assert.strictEqual((await off(free, "other")).status, 404); assert.strictEqual((await off(free)).status, 200); assert.strictEqual((await list()).find((f) => f.id === free.id).status, "inactive");
    assert.strictEqual((await call(editFloor, "admin", "PATCH", { name: free.name, code: free.code }, free.id)).status, 200); assert.strictEqual((await list()).find((f) => f.id === free.id).status, "inactive", "editing must not switch it on");
  });
  await check("Checklists count as ready only when inline, midline and final are approved", async () => {
    for (const [n, stage] of ["inline", "midline", "final"].entries()) { assert.strictEqual((await step("checklists")).done, false, String(n)); assert.strictEqual((await call(approveList, "manager", "POST", { categoryId: category, stage, reference: "Approved sample", items: suggestedChecks("Dining tables", stage).map((name) => ({ name, type: "checklist" })) })).status, 201); }
    assert.strictEqual((await step("checklists")).done, true); assert.strictEqual((await step("products")).done, true); assert.strictEqual((await step("drawings")).done, false);
  });
  console.log(`\n  ${passed} passed, ${failed} failed\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
