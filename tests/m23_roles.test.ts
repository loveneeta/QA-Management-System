import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool } from "../src/db";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { canOpenWorkspace } from "../src/lib/auth/workspace-access";
import { reworkActions, type ReworkAction } from "../src/lib/qc/rework-actions";
import { middleware } from "../src/middleware";
import { GET as orders } from "../src/app/api/orders/route";
import { GET as order } from "../src/app/api/orders/[id]/route";
import { GET as customers } from "../src/app/api/customers/route";
import { GET as products } from "../src/app/api/products/route";
import { GET as product } from "../src/app/api/products/[id]/route";
import { GET as drawings } from "../src/app/api/products/[id]/drawings/route";
import { GET as rejections } from "../src/app/api/qc/rejections/route";
import { GET as defectTypes } from "../src/app/api/qc/defect-types/route";
import { GET as templates } from "../src/app/api/qc/checklist-templates/route";
import { GET as lines } from "../src/app/api/qc/lines/route";
import { GET as inspection } from "../src/app/api/qc/inspections/[id]/route";
import { GET as reworkGet, PATCH as reworkPatch } from "../src/app/api/qc/rework/[id]/route";
import { POST as reinspect } from "../src/app/api/qc/rework/[id]/reinspect/route";
import { GET as reworkList } from "../src/app/api/qc/rework/route";
import { GET as manufacturing } from "../src/app/api/manufacturing/route";
import { POST as upload } from "../src/app/api/qc/evidence/upload/route";
import { GET as evidenceView } from "../src/app/api/qc/evidence/[id]/view/route";
import { GET as reports } from "../src/app/api/reports/dashboard/route";
import { GET as users } from "../src/app/api/users/route";
import { GET as config } from "../src/app/api/qc/config/route";
import { GET as security } from "../src/app/api/system/security-status/route";

type Any = any;
const ROLES = ["QA_MANAGER", "COMPANY_ADMIN", "QA_INSPECTOR", "PRODUCTION_SUPERVISOR", "AUDITOR", "EMPLOYEE_REPORTER"] as const;
type Role = (typeof ROLES)[number];

async function run() {
  console.log("\n  M23 — EVERY ROLE: SCREENS, BUTTONS AND SERVER AGREE\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await client.query(sql, v)).rows[0].id as string;
  let tenant = "", productId = "", orderId = "", line = "", floorA = "", floorB = "", inspId = "";
  const person = {} as Record<Role, { userId: string; session: string }>, people: Record<string, string> = {};
  try {
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M23 Tenant', $2, 'M23', 'active') RETURNING id`, [`M23_${runId}`, `m23-${runId}.test`]);
    const user = async (name: string, role: string) => { const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, 'x', $2, 'active', false) RETURNING id`, [`m23_${name}_${runId}@test.internal`, `M23 ${name}`]); await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, id, role]); return id; };
    for (const role of ROLES) people[role] = await user(role.toLowerCase(), role);
    people.otherInspector = await user("inspector2", "QA_INSPECTOR");
    const floor = (n: string) => one(`INSERT INTO factory_floors (tenant_id, name, code, status) VALUES ($1, $2, $2, 'active') RETURNING id`, [tenant, n]);
    floorA = await floor("A"); floorB = await floor("B");
    await client.query(`INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id) VALUES ($1, $2, $3)`, [tenant, people.PRODUCTION_SUPERVISOR, floorA]);
    const category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'C', 'Furniture') RETURNING id`, [tenant]);
    productId = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, $3, 'Oak table', 'active') RETURNING id`, [tenant, category, `T-${runId}`]);
    orderId = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'pending_inline_qc', CURRENT_DATE + 9) RETURNING id`, [tenant, `PO-${runId}`]);
    line = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 40, 'pending_inline_qc') RETURNING id`, [tenant, orderId, productId]);
    inspId = await one(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, floor_id) VALUES ($1, $2, $3, $4, $5, $6, 'inline', 'in_progress', 5, 0, 0, 0, $7) RETURNING id`, [tenant, `QC-${runId}`, orderId, line, productId, people.QA_INSPECTOR, floorA]);
    await client.query("COMMIT;");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  const session = async (userId: string, roleId: string) => (await createSession({ userId, tenantId: tenant, roleId })).sessionId;
  for (const role of ROLES) person[role] = { userId: people[role], session: await session(people[role], role) };
  const sOther = await session(people.otherInspector, "QA_INSPECTOR");
  const rq = (path: string, s: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const at = (id: string) => ({ params: Promise.resolve({ id }) });

  await check("Reporters cannot read orders, customers, products, drawings or rejections, and inspectors cannot read customer contacts", async () => {
    const reads: [string, (s: string) => Promise<Response>][] = [["orders", (s) => orders(rq("/api/orders", s))], ["order", (s) => order(rq(`/api/orders/${orderId}`, s), at(orderId))], ["customers", (s) => customers(rq("/api/customers", s))], ["products", (s) => products(rq("/api/products", s))],
      ["product", (s) => product(rq(`/api/products/${productId}`, s), at(productId))], ["drawings", (s) => drawings(rq(`/api/products/${productId}/drawings`, s), at(productId))], ["rejections", (s) => rejections(rq("/api/qc/rejections", s))]];
    for (const role of ROLES) for (const [name, read] of reads) assert.strictEqual((await read(person[role].session)).status, role === "EMPLOYEE_REPORTER" || (role === "QA_INSPECTOR" && name === "customers") ? 403 : 200, `${role} ${name}`);
  });
  await check("Every page offered in the menu can load its data", async () => {
    const pages: [string, (s: string) => Promise<Response>][] = [["/orders", (s) => orders(rq("/api/orders", s))], ["/products", (s) => products(rq("/api/products", s))], ["/manufacturing", (s) => manufacturing(rq("/api/manufacturing", s))], ["/qc/inline", (s) => lines(rq("/api/qc/lines", s))], ["/workspace/midline_qc", (s) => lines(rq("/api/qc/lines", s))],
      ["/workspace/rework", (s) => reworkList(rq("/api/qc/rework", s))], ["/workspace/reports", (s) => reports(rq("/api/reports/dashboard", s))], ["/qc/checklists", (s) => templates(rq("/api/qc/checklist-templates", s))], ["/team", (s) => users(rq("/api/users", s))], ["/workspace/launch", (s) => security(rq("/api/system/security-status", s))]];
    for (const role of ROLES) for (const [path, load] of pages) { const status = (await load(person[role].session)).status; assert.strictEqual(status !== 403, canOpenWorkspace(path, role), `${role} ${path}: server ${status}`); }
    assert.notStrictEqual((await config(rq(`/api/qc/config?inspectionId=${inspId}`, person.QA_INSPECTOR.session))).status, 403);
    assert.strictEqual((await defectTypes(rq("/api/qc/defect-types", person.COMPANY_ADMIN.session))).status, 200);
  });
  await check("Boards link only to inspections the person can really open", async () => {
    const open = async (s: string) => { const d = await (await lines(rq("/api/qc/lines", s))).json(), listed = d.openable.includes(inspId), status = (await inspection(rq(`/api/qc/inspections/${inspId}`, s), at(inspId))).status; assert.strictEqual(listed, status === 200); return [listed, d.mine.includes(inspId)]; };
    assert.deepStrictEqual(await open(person.QA_INSPECTOR.session), [true, true]); assert.deepStrictEqual(await open(sOther), [false, false]); assert.deepStrictEqual(await open(person.QA_MANAGER.session), [true, false]); assert.deepStrictEqual(await open(person.PRODUCTION_SUPERVISOR.session), [true, false]);
    await adminPool.query("UPDATE qc_inspections SET floor_id=$1 WHERE id=$2", [floorB, inspId]); assert.deepStrictEqual(await open(person.PRODUCTION_SUPERVISOR.session), [false, false]);
  });
  await check("Rework buttons match what the server accepts, for every role and state", async () => {
    let n = 0;
    const make = async (status: string, assignee: string | null) => (await adminPool.query(`INSERT INTO rework_orders (tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id, piece_number, defect_category, defect_description, rework_status, assigned_to_user_id, affected_quantity)
      VALUES ($1, $2, $3, $4, $5, $6, 1, 'Joinery', 'Loose', $7, $8, 1) RETURNING id`, [tenant, `RW-${runId}-${++n}`, inspId, orderId, line, productId, status, assignee])).rows[0].id as string;
    const patch = (id: string, role: Role, body: object) => reworkPatch(rq(`/api/qc/rework/${id}`, person[role].session, "PATCH", body), at(id));
    const tries: Record<Exclude<ReworkAction, "photo" | "open_reinspection">, (id: string, role: Role) => Promise<Response>> = {
      assign: (id, role) => patch(id, role, { status: "assigned", assignedToUserId: people.PRODUCTION_SUPERVISOR }), start: (id, role) => patch(id, role, { status: "in_progress" }), complete: (id, role) => patch(id, role, { status: "completed" }),
      request_reinspection: (id, role) => patch(id, role, { status: "awaiting_reinspection" }), reinspect: (id, role) => reinspect(rq(`/api/qc/rework/${id}/reinspect`, person[role].session, "POST", {}), at(id)), close: (id, role) => patch(id, role, { status: "closed" }) };
    for (const status of ["open", "assigned", "in_progress", "completed", "awaiting_reinspection", "reinspection_failed", "reinspection_passed", "closed"]) for (const assignee of status === "open" ? [null] : [null, people.PRODUCTION_SUPERVISOR]) for (const role of ROLES) {
      if (role === "EMPLOYEE_REPORTER") continue;
      const first = await make(status, assignee), detail = (await (await reworkGet(rq(`/api/qc/rework/${first}`, person[role].session), at(first))).json()).reworkOrder as Any;
      const offered = reworkActions({ roleId: role, userId: person[role].userId }, detail);
      for (const action of Object.keys(tries) as (keyof typeof tries)[]) {
        // Setting the status it already has changes nothing, so there is no button for it.
        if (({ start: "in_progress", complete: "completed", request_reinspection: "awaiting_reinspection", close: "closed" } as Record<string, string>)[action] === status) continue;
        const id: string = await make(status, assignee), ok: boolean = (await tries[action](id, role)).status < 300;
        // A manager can reinspect directly, so the slower "request" step is deliberately not shown to them.
        if (action === "request_reinspection" && offered.includes("reinspect")) continue;
        assert.strictEqual(offered.includes(action), ok, `${role}, ${status}, ${assignee ? "assigned" : "unassigned"}: ${action} offered=${offered.includes(action)} server=${ok}`);
      }
    }
  });
  await check("Supervisors photograph finished repairs assigned to them, and nothing else", async () => {
    const me = person.PRODUCTION_SUPERVISOR, photoData = async (color: string) => `data:image/jpeg;base64,${(await sharp({ create: { width: 640, height: 480, channels: 3, background: color } }).jpeg().toBuffer()).toString("base64")}`;
    const defectId = (await adminPool.query(`INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended) VALUES ($1, $2, 3, 'J1', 'Joinery', 'major', 'Loose', 'rework') RETURNING id`, [tenant, inspId])).rows[0].id;
    let n = 0;
    const repair = async (status: string, owner: string | null) => (await adminPool.query(`INSERT INTO rework_orders (tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id, piece_number, defect_id, defect_category, defect_description, rework_status, assigned_to_user_id, affected_quantity)
      VALUES ($1, $2, $3, $4, $5, $6, 3, $7, 'Joinery', 'Loose', $8, $9, 1) RETURNING id`, [tenant, `RP-${runId}-${++n}`, inspId, orderId, line, productId, defectId, status, owner])).rows[0].id as string;
    const send = async (reworkOrderId: string | undefined, extra: object = {}, s = me.session) => { const r = await upload(rq("/api/qc/evidence/upload", s, "POST", { inspectionId: inspId, pieceNumber: 3, defectId, reworkOrderId, evidenceType: "rework_after", originalImageBase64: await photoData("#a07040"), ...extra })); return { status: r.status, body: await r.json() as Any }; };
    const mine = await repair("in_progress", me.userId), other = await repair("in_progress", people.QA_MANAGER);
    // The inspection is on floor B, which this supervisor does not run: only the repair gives access.
    assert.strictEqual((await config(rq(`/api/qc/config?inspectionId=${inspId}`, me.session))).status, 200, "camera guide");
    const ok = await send(mine); assert.strictEqual(ok.status, 201, JSON.stringify(ok.body)); assert.strictEqual(ok.body.evidence.piece_number, 3); assert.strictEqual(ok.body.evidence.created_by, me.userId);
    const view = async (id: string, s = me.session) => (await evidenceView(rq(`/api/qc/evidence/${id}/view`, s), at(id))).status;
    assert.strictEqual(await view(ok.body.evidence.id), 200, "sees the photo just taken");
    assert.strictEqual((await send(await repair("completed", me.userId))).status, 201);
    assert.strictEqual((await send(other)).status, 403, "someone else's repair"); assert.strictEqual((await send(await repair("in_progress", null))).status, 403, "unassigned repair"); assert.strictEqual((await send(undefined)).status, 403, "no repair named");
    for (const evidenceType of ["inspection_photo", "defect_photo", "rework_before"]) assert.strictEqual((await send(mine, { evidenceType })).status, 403, evidenceType);
    for (const status of ["assigned", "awaiting_reinspection", "reinspection_passed", "closed"]) assert.strictEqual((await send(await repair(status, me.userId))).status, 409, status);
    assert.strictEqual((await send(mine, { pieceNumber: 1 })).status, 400, "another piece");
    for (const role of ["AUDITOR", "EMPLOYEE_REPORTER"] as const) assert.strictEqual((await send(mine, {}, person[role].session)).status, 403, role);
    // A photo of an unrelated piece on the same inspection stays out of reach.
    const unrelated = await upload(rq("/api/qc/evidence/upload", person.QA_INSPECTOR.session, "POST", { inspectionId: inspId, pieceNumber: 5, evidenceType: "inspection_photo", originalImageBase64: await photoData("#4070a0") })), unrelatedId = (await unrelated.json()).evidence.id;
    assert.strictEqual(await view(unrelatedId), 404); assert.strictEqual(await view(unrelatedId, person.QA_INSPECTOR.session), 200);
    // Buttons say the same.
    const offered = (status: string, owner: string | null, role: Role = "PRODUCTION_SUPERVISOR") => reworkActions({ roleId: role, userId: person[role].userId }, { rework_status: status, assigned_to_user_id: owner }).includes("photo");
    assert.ok(offered("in_progress", me.userId) && offered("completed", me.userId)); assert.ok(!offered("assigned", me.userId) && !offered("awaiting_reinspection", me.userId) && !offered("in_progress", people.QA_MANAGER) && !offered("in_progress", null) && !offered("in_progress", null, "AUDITOR"));
  });
  await check("Colleagues on one connection have separate request limits, with a ceiling per address", async () => {
    const ip = `203.0.113.${crypto.randomInt(1, 250)}`;
    const hit = (path: string, token?: string) => middleware(new NextRequest(`http://localhost:3000${path}`, { headers: { "x-forwarded-for": ip, ...(token ? { Cookie: `${SESSION_COOKIE_NAME}=${token}` } : {}) } }));
    const many = async (n: number, path: string, token?: string) => { let blocked = 0; for (let i = 0; i < n; i++) if ((await hit(path, token)).status === 429) blocked++; return blocked; };
    assert.strictEqual(await many(125, "/api/orders", "first-person"), 5); assert.strictEqual(await many(120, "/api/orders", "second-person"), 0);
    assert.strictEqual(await many(125, "/api/orders"), 5, "signed out");
    assert.strictEqual(await many(300, `/api/products/${productId}/photo`, "first-person"), 0, "a page of pictures");
    let blocked = 0; for (let i = 0; i < 500; i++) if ((await hit("/api/orders", `made-up-${i}`)).status === 429) blocked++; assert.ok(blocked >= 140, `inventing sessions must hit the ceiling, blocked ${blocked}`);
    assert.strictEqual(await many(12, "/api/auth/login"), 2, "login limit unchanged");
  });
  console.log(`\n  M23: ${passed} passed, ${failed} failed\n`); await adminPool.end().catch(() => {}); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
