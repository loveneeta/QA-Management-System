import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { evaluateLine, midlineSample, piecesMade, type LineInput, type LineInspection } from "../src/lib/qc/line-process";
import { routeSteps } from "../src/lib/manufacturing";
import { POST as createInspection } from "../src/app/api/qc/inspections/route";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { PATCH as reworkPatch } from "../src/app/api/qc/rework/[id]/route";
import { POST as reinspect } from "../src/app/api/qc/rework/[id]/reinspect/route";
import { GET as linesGet } from "../src/app/api/qc/lines/route";
import { GET as manufacturingGet, POST as manufacturingPost } from "../src/app/api/manufacturing/route";

const PASSWORD = "M20TestPass!2026";
const request = (path: string, method: string, sessionId: string, body?: unknown) => new NextRequest(`http://localhost:3000${path}`, {
  method, headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Host: "localhost:3000", Cookie: `${SESSION_COOKIE_NAME}=${sessionId}` },
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});
const at = (id: string) => ({ params: Promise.resolve({ id }) });

async function run() {
  console.log("\n  M20 — INLINE TO MIDLINE PROCESS\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void> | void) {
    try { await fn(); console.log(`  [PASS] ${name}`); passed++; }
    catch (err) { console.error(`  [FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`); failed++; }
  }

  // ---- Pure rules ----
  let clock = 0;
  const insp = (stage: string, status: string, extra: Partial<LineInspection> = {}): LineInspection => ({
    id: `i${++clock}`, stage, inspection_number: `QC-${clock}`, status, is_reinspection: false, drawing_id: "d1",
    inspected_quantity: 5, accepted_quantity: 5, rework_quantity: 0, rejected_quantity: 0, production_progress_pct: stage === "midline" ? 40 : null,
    created_at: new Date(2026, 0, 1, 0, clock).toISOString(), ...extra });
  const line = (inspections: LineInspection[], extra: Partial<LineInput> = {}) => evaluateLine({
    orderedQuantity: 100, route: null, currentDrawing: { id: "d1", drawing_number: "D", version: "v1" }, inspections, rework: [], findings: [], ...extra });

  await check("A new line can only start inline", () => {
    const l = line([]);
    assert.strictEqual(l.blocked.inline, null);
    assert.match(l.blocked.midline!, /Inline QC of the first pieces has not been done/);
    assert.match(l.blocked.final!, /Midline QC has not been done/);
  });
  await check("Inline blocks midline until it is decided, then releases it", () => {
    for (const status of ["in_progress", "submitted"]) assert.ok(line([insp("inline", status)]).blocked.midline);
    assert.strictEqual(line([insp("inline", "approved")]).blocked.midline, null);
    assert.match(line([insp("inline", "rejected")]).blocked.midline!, /did not pass/);
    assert.strictEqual(line([insp("inline", "rejected")]).blocked.inline, null, "a failed inline can be repeated");
  });
  await check("Every inline rework order must close, not just the first", () => {
    const i = insp("inline", "rework_required", { accepted_quantity: 3, rework_quantity: 2 });
    const rework = (a: string, b: string) => [a, b].map((rework_status, n) => ({ id: `r${n}`, rework_number: `RW-${n}`, rework_status, original_inspection_id: i.id }));
    assert.match(line([i], { rework: rework("reinspection_passed", "open") }).blocked.midline!, /RW-1/);
    assert.strictEqual(line([i], { rework: rework("reinspection_passed", "closed") }).inline.status, "passed");
  });
  await check("Scrap among the first pieces means repeat inline", () => {
    const i = insp("inline", "rework_required", { accepted_quantity: 4, rejected_quantity: 1 });
    assert.strictEqual(line([i]).inline.status, "repeat");
    const r = insp("inline", "rework_required", { accepted_quantity: 4, rework_quantity: 1 });
    assert.strictEqual(line([r], { rework: [{ id: "r", rework_number: "RW", rework_status: "rejected", original_inspection_id: r.id }] }).inline.status, "repeat");
  });
  await check("A new drawing version voids the inline clearance", () => {
    const l = line([insp("inline", "approved")], { currentDrawing: { id: "d2", drawing_number: "D", version: "v2" } });
    assert.match(l.blocked.midline!, /drawing changed to D v2/);
    assert.strictEqual(l.blocked.inline, null);
  });
  await check("Final waits for midline and its rework", () => {
    const inline = insp("inline", "approved");
    const mid = insp("midline", "rework_required", { accepted_quantity: 4, rework_quantity: 1 });
    const rework = [{ id: "r", rework_number: "RW-9", rework_status: "in_progress", original_inspection_id: mid.id }];
    assert.match(line([inline, mid], { rework }).blocked.final!, /RW-9/);
    assert.strictEqual(line([inline, mid], { rework: [{ ...rework[0], rework_status: "closed" }] }).blocked.final, null);
    assert.ok(line([inline, insp("midline", "approved"), insp("inline", "in_progress")]).blocked.final, "a repeated inline must settle first");
  });
  await check("Supplier-made lines skip inline; those finished by the supplier skip midline too", () => {
    const route = (finishInHouse: boolean) => { const steps = routeSteps({ sourcing: "outsource", entryStage: "supplier", supplierId: "x", finishInHouse });
      return { sourcing: "outsource", steps, events: steps.slice(0, 6).map((_, step_index) => ({ step_index, outcome: "pass" })) }; };
    assert.strictEqual(line([], { route: route(false) }).blocked.final, null);
    assert.strictEqual(line([], { route: route(true) }).blocked.midline, null);
    assert.match(line([], { route: route(true) }).blocked.final!, /Midline/);
  });
  await check("In-house routes place inline after assembly and before finishing", () => {
    const steps = routeSteps({ sourcing: "in_house", entryStage: "raw_material", finishInHouse: false });
    assert.ok(steps.indexOf("assembly_verify") < steps.indexOf("inline") && steps.indexOf("inline") < steps.indexOf("sanding") && steps.indexOf("polishing") < steps.indexOf("midline"));
    const l = line([], { route: { sourcing: "in_house", steps, events: [] } });
    assert.match(l.blocked.inline!, /Accept materials first/);
  });
  await check("Midline samples come from pieces already made", () => {
    assert.strictEqual(piecesMade(101, 50), 51);
    assert.strictEqual(midlineSample({ rule_type: "percentage", percentage: "10" }, 40, 0), 4);
    assert.strictEqual(midlineSample({ rule_type: "fixed_quantity", fixed_quantity: 20 }, 8, 0), 8);
    assert.strictEqual(midlineSample(null, 8, 12), 12);
  });

  // ---- Through the real APIs ----
  const runId = crypto.randomBytes(4).toString("hex");
  const hash = await hashPassword(PASSWORD);
  const client = await adminPool.connect();
  const one = async (sql: string, values: unknown[]) => (await client.query(sql, values)).rows[0].id as string;
  let tenant = "", manager = "", inspector = "", product = "", order = "", item = "", routedItem = "";
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M20-WM', 'active') RETURNING id`, [`M20_${runId}`, `M20 Tenant ${runId}`, `m20-${runId}.test`]);
    const user = async (name: string, role: string) => {
      const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m20_${name}_${runId}@test.internal`, hash, `M20 ${name}`]);
      await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, id, role]); return id; };
    manager = await user("manager", "QA_MANAGER"); inspector = await user("inspector", "QA_INSPECTOR");
    const category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Tables') RETURNING id`, [tenant, `CAT-${runId}`]);
    product = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status, length_mm, width_mm, height_mm, tolerance_mm) VALUES ($1, $2, $3, 'Oak Table', 'active', 1200, 600, 750, 2) RETURNING id`, [tenant, category, `SKU-${runId}`]);
    order = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'pending_inline_qc', CURRENT_DATE + 14) RETURNING id`, [tenant, `ORD-${runId}`]);
    const lineItem = () => one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 40, 'pending_inline_qc') RETURNING id`, [tenant, order, product]);
    item = await lineItem(); routedItem = await lineItem();
    await client.query("COMMIT;");
  } catch (err) { await client.query("ROLLBACK;"); throw err; } finally { client.release(); }
  const sManager = (await createSession({ userId: manager, tenantId: tenant, roleId: "QA_MANAGER" })).sessionId;
  const sInspector = (await createSession({ userId: inspector, tenantId: tenant, roleId: "QA_INSPECTOR" })).sessionId;
  const start = (body: object, orderItemId = item) => createInspection(request("/api/qc/inspections", "POST", sInspector, { orderId: order, orderItemId, ...body }));
  const started = async (body: object) => { const r = await start(body); const j = await r.json(); assert.strictEqual(r.status, 201, j.error); return j.inspection; };
  const submit = (id: string, accepted: number, rework: number, rejected: number) => adminPool.query(
    `UPDATE qc_inspections SET status='submitted', accepted_quantity=$2, rework_quantity=$3, rejected_quantity=$4 WHERE id=$1`, [id, accepted, rework, rejected]);
  const defect = (id: string, piece: number, action: string, code: string) => adminPool.query(
    `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
     VALUES ($1, $2, $3, $4, 'Joinery', 'major', 'Loose joint', $5)`, [tenant, id, piece, code, action]);
  const decide = async (id: string, decision: string, notes = "Reviewed on the line") => {
    const r = await approve(request(`/api/qc/inspections/${id}/approve`, "POST", sManager, { decision, notes, password: PASSWORD }), at(id));
    return { status: r.status, body: await r.json() }; };
  const itemStatus = async () => (await adminPool.query("SELECT status FROM production_order_items WHERE id=$1", [item])).rows[0].status;

  let inlineId = "", midlineId = "";
  await check("Midline is refused before inline is cleared", async () => {
    const r = await start({ stage: "midline", productionProgressPct: 30, samplingRuleType: "manual", samplingReason: "x", inspectedQuantity: 2 });
    assert.strictEqual(r.status, 409);
  });
  await check("Two people cannot open the same inline at once", async () => {
    const results = await Promise.all([start({ stage: "inline" }), start({ stage: "inline" })]);
    assert.deepStrictEqual(results.map((r) => r.status).sort(), [201, 409]);
    const ok = await results.find((r) => r.status === 201)!.json();
    inlineId = ok.inspection.id;
    assert.strictEqual(ok.inspection.inspected_quantity, 5);
  });
  await check("Inline with bad pieces cannot simply be approved", async () => {
    await defect(inlineId, 2, "rework", "JOINT-01"); await defect(inlineId, 4, "rework", "SURF-02"); await submit(inlineId, 3, 2, 0);
    assert.strictEqual((await decide(inlineId, "approved")).status, 409);
  });
  await check("Production is released only after the last repair passes reinspection", async () => {
    const { status, body } = await decide(inlineId, "rework_required");
    assert.strictEqual(status, 200); assert.strictEqual(body.createdReworkIds.length, 2); assert.strictEqual(body.inlineCleared, false);
    for (const [n, id] of body.createdReworkIds.entries()) {
      for (const next of ["in_progress", "completed"]) assert.strictEqual((await reworkPatch(request(`/api/qc/rework/${id}`, "PATCH", sManager, { status: next }), at(id))).status, 200);
      const re = await reinspect(request(`/api/qc/rework/${id}/reinspect`, "POST", sInspector, {}), at(id));
      const reId = (await re.json()).reinspection.id; await submit(reId, 1, 0, 0);
      const result = await decide(reId, "approved");
      assert.strictEqual(result.status, 200, result.body.error);
      assert.strictEqual(result.body.inlineCleared, n === 1);
      assert.strictEqual(await itemStatus(), n === 1 ? "in_production" : "pending_inline_qc");
    }
  });
  await check("Midline needs progress and cannot sample more than has been made", async () => {
    const base = { stage: "midline", samplingRuleType: "manual", samplingReason: "Mid-run check" };
    assert.strictEqual((await start({ ...base, inspectedQuantity: 3 })).status, 400);
    const r = await start({ ...base, inspectedQuantity: 9, productionProgressPct: 20 });
    assert.strictEqual(r.status, 400); assert.match((await r.json()).error, /about 8 pieces/);
  });
  await check("Midline re-checks each inline finding", async () => {
    midlineId = (await started({ stage: "midline", samplingRuleType: "manual", samplingReason: "Mid-run check", inspectedQuantity: 4, productionProgressPct: 50 })).id;
    const names = (await adminPool.query("SELECT DISTINCT item_name FROM qc_inspection_items WHERE inspection_id=$1 AND item_name LIKE 'Inline finding%'", [midlineId])).rows.map((r) => r.item_name);
    assert.strictEqual(names.length, 2); assert.ok(names.some((n) => n.includes("JOINT-01")));
  });
  await check("Final is refused while midline is open", async () => {
    const r = await start({ stage: "final", inspectedQuantity: 5 });
    assert.strictEqual(r.status, 409); assert.match((await r.json()).error, /still being inspected/);
  });
  await check("A scrapped piece gets a rejection, not a rework order as well", async () => {
    await defect(midlineId, 1, "scrap_reject", "CRACK-01"); await submit(midlineId, 3, 0, 1);
    const { status, body } = await decide(midlineId, "rework_required");
    assert.strictEqual(status, 200, body.error);
    assert.strictEqual(body.createdReworkIds.length, 0); assert.strictEqual(body.createdRejectionIds.length, 1);
  });
  await check("The board API reports the line as ready for final", async () => {
    const { lines } = await (await linesGet(request("/api/qc/lines", "GET", sInspector))).json();
    const l = lines.find((x: { id: string }) => x.id === item);
    assert.strictEqual(l.process.current, "final"); assert.strictEqual(l.process.blocked.final, null);
  });
  await check("Midline progress cannot go backwards", async () => {
    const r = await start({ stage: "midline", samplingRuleType: "manual", samplingReason: "Second check", inspectedQuantity: 2, productionProgressPct: 30 });
    assert.strictEqual(r.status, 400);
  });
  await check("Repeating a cleared inline needs a reason and puts production back on hold", async () => {
    assert.strictEqual((await start({ stage: "inline" })).status, 409);
    await started({ stage: "inline", repeatReason: "New cutter fitted" });
    assert.strictEqual(await itemStatus(), "pending_inline_qc");
    assert.strictEqual((await start({ stage: "final", inspectedQuantity: 5 })).status, 409);
  });
  await check("The manufacturing inline checkpoint cannot be ticked without a cleared inline", async () => {
    const post = async (body: object) => { const r = await manufacturingPost(request("/api/manufacturing", "POST", sManager, body)); return { status: r.status, body: await r.json() }; };
    const plan = await post({ action: "plan", orderItemId: routedItem, routing: { sourcing: "in_house", entryStage: "assembly", supplierId: "", finishInHouse: false } });
    assert.strictEqual(plan.status, 201, plan.body.error);
    const planId = plan.body.id;
    const steps = (await adminPool.query("SELECT steps FROM manufacturing_plans WHERE id=$1", [planId])).rows[0].steps as string[];
    for (const step of steps.slice(0, steps.indexOf("inline"))) await adminPool.query(
      `INSERT INTO manufacturing_events (tenant_id, plan_id, step_index, outcome, notes, recorded_by) VALUES ($1, $2, $3, 'pass', 'Fixture', $4)`, [tenant, planId, steps.indexOf(step), manager]);
    const tick = { action: "step", planId, stepIndex: steps.indexOf("inline"), outcome: "pass", notes: "Looks fine", reference: "D v1", checkResults: ["pass", "pass", "pass"] };
    const refused = await post(tick);
    assert.strictEqual(refused.status, 409, refused.body.error); assert.match(refused.body.error, /Inline QC/);
    const id = (await (await start({ stage: "inline" }, routedItem)).json()).inspection.id;
    await submit(id, 5, 0, 0); assert.strictEqual((await decide(id, "approved")).status, 200);
    // Approval closes the checkpoint by itself, so there is nothing left to tick.
    assert.strictEqual((await post(tick)).status, 409);
    const linked = (await adminPool.query("SELECT inspection_id FROM manufacturing_events WHERE plan_id=$1 AND step_index=$2", [planId, steps.indexOf("inline")])).rows[0].inspection_id;
    assert.strictEqual(linked, id);
    const listed = await (await manufacturingGet(request("/api/manufacturing", "GET", sManager))).json();
    assert.strictEqual(listed.plans[0].process.inline.status, "passed");
  });

  console.log(`\n  M20: ${passed} passed, ${failed} failed  (fixture: m20_manager_${runId}@test.internal)\n`);
  await adminPool.end().catch(() => {});
  process.exit(failed ? 1 : 0);
}
run().catch((err) => { console.error(err); process.exit(1); });
