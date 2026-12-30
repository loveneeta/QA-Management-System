import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { homeTasks } from "../src/lib/operations/home-tasks";
import { stageTopics } from "../src/lib/manufacturing";
import { POST as addCategory } from "../src/app/api/categories/route";
import { POST as addCustomer } from "../src/app/api/customers/route";
import { GET as listClearances } from "../src/app/api/dispatch/clearances/route";
import { POST as ship } from "../src/app/api/dispatch/shipments/route";
import { GET as routes, POST as route } from "../src/app/api/manufacturing/route";
import { GET as work } from "../src/app/api/operations/route";
import { GET as readOrder, PATCH as editOrder } from "../src/app/api/orders/[id]/route";
import { GET as orders, POST as addOrder } from "../src/app/api/orders/route";
import { POST as addProduct } from "../src/app/api/products/route";
import { POST as upload } from "../src/app/api/qc/evidence/upload/route";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { GET as inspection, PATCH as saveInspection } from "../src/app/api/qc/inspections/[id]/route";
import { POST as startInspection } from "../src/app/api/qc/inspections/route";
import { GET as lines } from "../src/app/api/qc/lines/route";
import { POST as dispose } from "../src/app/api/qc/rejections/[id]/disposition/route";
import { GET as rejections } from "../src/app/api/qc/rejections/route";
import { POST as reinspect } from "../src/app/api/qc/rework/[id]/reinspect/route";
import { PATCH as repair } from "../src/app/api/qc/rework/[id]/route";
import { GET as notices, PATCH as readNotices } from "../src/app/api/complaints/notifications/route";
import { GET as audit } from "../src/app/api/audit/route";
import { PATCH as editCustomer } from "../src/app/api/customers/[id]/route";
import { PATCH as moveStage } from "../src/app/api/orders/stage-tasks/[id]/route";
import { PATCH as editProduct } from "../src/app/api/products/[id]/route";
import { POST as discard } from "../src/app/api/qc/inspections/[id]/discard/route";
import { GET as reports } from "../src/app/api/reports/dashboard/route";

type Any = any;
type Handler = (req: NextRequest, ctx: Any) => Promise<Response>;
const PASSWORD = "M27-Test-Only-Pass!";
/** One real order, taken through every screen's own API by the people who would do each step. */
async function run() {
  console.log("\n  M27 — ONE ORDER FROM CUSTOMER TO DISPATCH\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect(), ids: Record<string, string> = {}, sessions: Record<string, string> = {};
  const people = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR" }; let tenant = "";
  try {
    const hash = await hashPassword(PASSWORD); await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = (await client.query(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M27 Tenant', $2, 'M27', 'active') RETURNING id`, [`M27_${runId}`, `m27-${runId}.test`])).rows[0].id;
    for (const [n, r] of Object.entries(people)) { ids[n] = (await client.query(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m27_${n}_${runId}@test.internal`, hash, `M27 ${n}`])).rows[0].id; await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[n], r]); }
    await client.query("COMMIT;");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  for (const [n, r] of Object.entries(people)) sessions[n] = (await createSession({ userId: ids[n], tenantId: tenant, roleId: r })).sessionId;
  const call = async (h: Handler, who: string, path: string, method = "GET", body?: unknown, id = "") => {
    const r = await h(new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
    return { status: r.status, body: (await r.json()) as Any };
  };
  const ok = async (...args: Parameters<typeof call>) => { const r = await call(...args); assert.ok(r.status < 300, `${args[1]} ${args[3] || "GET"} ${args[2]}: ${r.status} ${JSON.stringify(r.body).slice(0, 260)}`); return r.body; };
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const photo = `data:image/jpeg;base64,${(await sharp({ create: { width: 800, height: 600, channels: 3, background: "#a07040" } }).jpeg().toBuffer()).toString("base64")}`;
  let order = "", line = "", plan = "", product = "";
  const orderNow = async () => (await ok(orders, "manager", `/api/orders?id=${order}`)).orders[0];
  const gate = async () => (await ok(lines, "manager", "/api/qc/lines")).lines.find((l: Any) => l.id === line);
  const nextStep = async () => { const d = await ok(routes, "manager", "/api/manufacturing"); return d.plans.find((p: Any) => p.id === plan).steps[d.next[plan]] ?? "done"; };
  const step = async (who: string, name: string, extra: object = {}) => { const d = await ok(routes, "manager", "/api/manufacturing"), i = d.next[plan]; assert.strictEqual(d.plans[0].steps[i], name, `next step is ${d.plans[0].steps[i]}, not ${name}`);
    return ok(route, who, "/api/manufacturing", "POST", { action: "step", planId: plan, stepIndex: i, outcome: name === "hardware" ? "na" : "pass", notes: "Checked", reference: "Approved sample", checkResults: name === "hardware" ? [] : (stageTopics[name] || []).map(() => "pass"), ...extra }); };
  /** Does what the inspection screen does: photographs, fills in every check, logs defects, submits. */
  const inspect = async (id: string, bad: { piece: number; action: string }[] = []) => {
    const { inspection: i } = await ok(inspection, "inspector", `/api/qc/inspections/${id}`, "GET", undefined, id);
    await ok(upload, "inspector", "/api/qc/evidence/upload", "POST", { inspectionId: id, pieceNumber: 1, evidenceType: "inspection_photo", originalImageBase64: photo });
    for (const b of bad) await ok(upload, "inspector", "/api/qc/evidence/upload", "POST", { inspectionId: id, pieceNumber: b.piece, evidenceType: "defect_photo", originalImageBase64: photo });
    const scrap = bad.filter((b) => b.action === "scrap_reject").length, fix = bad.length - scrap;
    await ok(saveInspection, "inspector", `/api/qc/inspections/${id}`, "PATCH", { items: i.items.map((x: Any) => ({ id: x.id, result: "pass", reviewed: true, measuredValue: x.item_type === "measurement" ? Number(x.nominal_value) : null })),
      defects: bad.map((b) => ({ pieceNumber: b.piece, defectCode: "STD-FINISH", defectCategory: "Finish", severity: "major", description: "Uneven polish", actionRecommended: b.action })), acceptedQuantity: i.inspected_quantity - bad.length, reworkQuantity: fix, rejectedQuantity: scrap, submit: true }, id);
  };
  const decide = (id: string, decision: string) => ok(approve, "manager", `/api/qc/inspections/${id}/approve`, "POST", { decision, notes: "Reviewed", password: PASSWORD, packagingVerified: true, labelingVerified: true, customerRequirementsVerified: true }, id);
  const begin = async (stage: string, extra: object = {}) => (await ok(startInspection, "inspector", "/api/qc/inspections", "POST", { stage, orderId: order, orderItemId: line, ...extra })).inspection.id as string;

  await check("Admin adds a category, customer, product and order, and each is saved", async () => {
    const category = (await ok(addCategory, "admin", "/api/categories", "POST", { name: "Chairs", code: "CHAIR" })).category.id;
    const customer = (await ok(addCustomer, "admin", "/api/customers", "POST", { code: "C1", name: "Oak Export", address: "Hamburg" })).customer.id;
    product = (await ok(addProduct, "admin", "/api/products", "POST", { sku: "CH-27", name: "Oak chair", categoryId: category, material: "Oak", lengthMm: 450, widthMm: 450, heightMm: 900, toleranceMm: 2 })).product.id;
    order = (await ok(addOrder, "admin", "/api/orders", "POST", { customerId: customer, orderNumber: "PO-27", targetDispatchDate: day(30), notes: "Two per carton", stageDates: { assembly_fit: day(5), polishing: day(10), packing: day(20), dispatch: day(30) }, stageAssignees: { assembly_fit: ids.inspector, polishing: ids.inspector, packing: ids.manager, dispatch: ids.supervisor }, items: [{ productId: product, orderedQuantity: 20, batchNumber: "B1", routing: { sourcing: "in_house", entryStage: "raw_material" } }] })).order.id;
    const o = await orderNow(); line = o.items[0].id; plan = o.items[0].routing.id; assert.deepStrictEqual([o.status, o.customer_name, o.notes, o.total_quantity, o.items[0].stageTasks.length], ["pending_inline_qc", "Oak Export", "Two per carton", 20, 4]);
  });
  await check("Materials come first; inline cannot start before them", async () => {
    assert.strictEqual((await call(startInspection, "inspector", "/api/qc/inspections", "POST", { stage: "inline", orderId: order, orderItemId: line })).status, 409);
    await ok(route, "manager", "/api/manufacturing", "POST", { action: "assign", planId: plan, userId: ids.inspector });
    await step("manager", "hardware"); await step("inspector", "raw_material"); await step("inspector", "machining"); await step("inspector", "assembly_fit"); await step("manager", "assembly_verify"); assert.strictEqual(await nextStep(), "inline");
  });
  let bad = "";
  await check("Inline finds a bad piece; repair, photo-backed reinspection and approval release production", async () => {
    const id = await begin("inline"); await inspect(id, [{ piece: 2, action: "rework" }]);
    const tasks = homeTasks(await ok(work, "manager", "/api/operations?view=tasks")); assert.ok(tasks.some((t) => t.kind === "Approval" && t.href.endsWith(id)));
    bad = (await decide(id, "rework_required")).createdReworkIds[0]; assert.strictEqual((await gate()).process.inline.status, "rework");
    await ok(repair, "manager", `/api/qc/rework/${bad}`, "PATCH", { assignedToUserId: ids.supervisor, targetCompletionDate: day(2) }, bad);
    assert.ok(homeTasks(await ok(work, "supervisor", "/api/operations?view=tasks")).some((t) => t.kind === "Rework"));
    for (const status of ["in_progress", "completed"]) await ok(repair, "supervisor", `/api/qc/rework/${bad}`, "PATCH", { status }, bad);
    const again = await ok(reinspect, "inspector", `/api/qc/rework/${bad}/reinspect`, "POST", {}, bad); const rid = again.reinspection?.id || again.inspection?.id || again.id; await inspect(rid); const done = await decide(rid, "approved");
    assert.strictEqual(done.inlineCleared, true); assert.strictEqual((await orderNow()).status, "in_production");
  });
  await check("An approved inline moves the route on by itself", async () => { assert.strictEqual(await nextStep(), "sanding"); });
  if (await nextStep() === "inline") await step("inspector", "inline");
  await check("Finishing, then midline on pieces already made; approval moves the route on", async () => {
    await step("inspector", "sanding"); await step("inspector", "polishing");
    const id = await begin("midline", { samplingRuleType: "manual", samplingReason: "Half made", inspectedQuantity: 4, productionProgressPct: 50 }); await inspect(id); await decide(id, "approved"); assert.strictEqual(await nextStep(), "final");
  });
  if (await nextStep() === "midline") await step("inspector", "midline");
  let clearance = "";
  await check("Final clears the good pieces, scraps one, and does not claim packing was checked", async () => {
    const id = await begin("final", { inspectedQuantity: 20 }); const { inspection: i } = await ok(inspection, "inspector", `/api/qc/inspections/${id}`, "GET", undefined, id);
    assert.ok(!i.items.some((x: Any) => /Packaging Quality|Carton/.test(x.item_name)), "packing is checked in its own step, after Final QC");
    await inspect(id, [{ piece: 5, action: "scrap_reject" }]); clearance = (await decide(id, "approved")).dispatchClearanceId;
    const c = (await ok(listClearances, "manager", "/api/dispatch/clearances")).clearances[0]; assert.deepStrictEqual([c.cleared_quantity, c.packaging_verified], [19, false]); assert.strictEqual(await nextStep(), "packing");
  });

  const send = (n: number) => call(ship, "supervisor", "/api/dispatch/shipments", "POST", { clearanceId: clearance, quantityShipped: n, carrierName: "Maersk", destinationAddress: "Hamburg" });
  await check("Nothing ships before packing is checked, or while the order is on hold", async () => {
    assert.strictEqual((await send(5)).status, 409); await step("manager", "packing");
    const c = (await ok(listClearances, "manager", "/api/dispatch/clearances")).clearances[0]; assert.strictEqual(c.packaging_verified, true);
    await ok(editOrder, "admin", `/api/orders/${order}`, "PATCH", { status: "on_hold" }, order); assert.strictEqual((await send(5)).status, 409);
    await ok(editOrder, "admin", `/api/orders/${order}`, "PATCH", { status: "active" }, order); assert.strictEqual((await orderNow()).status, "in_production");
  });
  await check("Partial and full shipments add up on every screen", async () => {
    assert.strictEqual((await send(15)).status, 200); assert.strictEqual((await send(5)).status, 400); assert.strictEqual((await send(4)).status, 200); assert.strictEqual((await orderNow()).status, "partially_dispatched");
    const k = (await ok(reports, "manager", "/api/reports/dashboard")).kpis; assert.deepStrictEqual([k.dispatch.total_cleared_qty, k.dispatch.total_dispatched_qty, k.rejections.total_rejected_units], [19, 19, 1]);
  });
  await check("The scrapped piece is settled, its replacement is checked and shipped, and the order completes", async () => {
    const r = (await ok(rejections, "manager", "/api/qc/rejections")).rejections[0]; await ok(dispose, "manager", `/api/qc/rejections/${r.id}/disposition`, "POST", { dispositionStatus: "scrap", dispositionNotes: "Cracked through" }, r.id);
    const id = await begin("final", { inspectedQuantity: 1 }); await inspect(id); clearance = (await decide(id, "approved")).dispatchClearanceId; assert.strictEqual((await send(1)).status, 200);
    assert.strictEqual((await orderNow()).status, "completed"); assert.strictEqual(await gate(), undefined); assert.strictEqual(await nextStep(), "done");
  });
  await check("Nobody is left with work on a finished order", async () => {
    for (const who of ["manager", "inspector", "supervisor"]) assert.deepStrictEqual(homeTasks(await ok(work, who, "/api/operations?view=tasks")).map((t) => `${who}: ${t.kind} ${t.title}`), []);
  });
  await check("A finished order refuses new inspections and holds", async () => {
    assert.ok((await call(startInspection, "inspector", "/api/qc/inspections", "POST", { stage: "inline", orderId: order, orderItemId: line, repeatReason: "Try again" })).status >= 400); assert.strictEqual((await call(editOrder, "admin", `/api/orders/${order}`, "PATCH", { status: "on_hold" }, order)).status, 409);
  });
  // A second order for everything that does not go to plan.
  const orderOf = async (number: string, quantity: number, sourcing = "in_house") => { const customers = (await adminPool.query("SELECT id FROM customers WHERE tenant_id=$1", [tenant])).rows;
    return call(addOrder, "admin", "/api/orders", "POST", { customerId: customers[0].id, orderNumber: number, targetDispatchDate: day(30), notes: "First note", stageDates: { assembly_fit: day(5), polishing: day(10), packing: day(20), dispatch: day(30) }, stageAssignees: { assembly_fit: ids.inspector, polishing: ids.inspector, packing: ids.manager, dispatch: ids.supervisor }, items: [{ productId: product, orderedQuantity: quantity, routing: { sourcing, entryStage: "assembly" } }] }); };
  const change = (body: object, who = "admin") => call(editOrder, who, `/api/orders/${order}`, "PATCH", body, order);
  await check("Order details can be edited, emptied and stay in step with the schedule", async () => {
    order = (await orderOf("PO-28", 10)).body.order.id; line = (await orderNow()).items[0].id; plan = (await orderNow()).items[0].routing.id;
    assert.strictEqual((await change({ priority: "urgent" }, "inspector")).status, 403); assert.strictEqual((await change({ targetDispatchDate: day(15) })).status, 409, "before packing");
    assert.strictEqual((await change({ priority: "urgent", notes: "", targetDispatchDate: day(40), items: [{ id: line, orderedQuantity: 12 }] })).status, 200);
    const o = await orderNow(); assert.deepStrictEqual([o.priority, o.notes, o.total_quantity, String(o.target_dispatch_date).slice(0, 10)], ["urgent", null, 12, day(40)]); assert.strictEqual(String(o.items[0].stageTasks.find((t: Any) => t.stage === "dispatch").plannedDate).slice(0, 10), day(40));
  });
  await check("Changing only who does a stage needs no reason, and plain dates never shift by a day", async () => {
    const t = (await orderNow()).items[0].stageTasks.find((x: Any) => x.stage === "polishing"); await ok(moveStage, "admin", `/api/orders/stage-tasks/${t.id}`, "PATCH", { plannedDate: String(t.plannedDate).slice(0, 10), assignedTo: ids.manager }, t.id);
    const supplier = await ok(route, "admin", "/api/manufacturing", "POST", { action: "supplier", name: "Glue Co" }); await ok(route, "admin", "/api/manufacturing", "POST", { action: "hardware", planId: plan, kind: "adhesive", itemName: "PVA glue", supplierId: supplier.id, batch: "G1", quantity: 5, specification: "D3", expiryDate: "2027-06-30" });
    const d = await ok(routes, "manager", "/api/manufacturing"), lot = d.hardware.find((h: Any) => h.plan_id === plan); assert.strictEqual(lot.expiry_date, "2027-06-30"); await adminPool.query("DELETE FROM manufacturing_hardware WHERE id=$1", [lot.id]);
  });
  await check("The dispatch date reads the same however it was stored", async () => {
    for (const stored of ["2027-05-04T00:00:00Z", "2027-05-03T18:30:00Z"]) { await adminPool.query("UPDATE production_orders SET target_dispatch_date=$2 WHERE id=$1", [order, stored]); assert.strictEqual((await ok(readOrder, "admin", `/api/orders/${order}`, "GET", undefined, order)).order.due, "2027-05-04"); }
  });
  await check("An inspection started by mistake can be discarded, with a reason, and the line starts again", async () => {
    await step("manager", "hardware"); const id = await begin("inline"); assert.strictEqual((await call(startInspection, "inspector", "/api/qc/inspections", "POST", { stage: "inline", orderId: order, orderItemId: line })).status, 409);
    const drop = (who: string, reason: string) => call(discard, who, `/api/qc/inspections/${id}/discard`, "POST", { reason }, id);
    assert.strictEqual((await drop("supervisor", "Wrong line chosen")).status, 403); assert.strictEqual((await drop("inspector", "x")).status, 400); assert.strictEqual((await drop("inspector", "Wrong line chosen")).status, 200); assert.strictEqual((await drop("inspector", "Again please")).status, 409);
    assert.strictEqual((await gate()).process.inline.status, "not_started"); assert.strictEqual((await call(saveInspection, "inspector", `/api/qc/inspections/${id}`, "PATCH", { submit: false }, id)).status, 409); const next = await begin("inline"); await inspect(next); await decide(next, "approved");
  });
  await check("On hold stops everyone; resuming puts the order back where it was", async () => {
    const before = (await orderNow()).status; assert.strictEqual((await change({ status: "on_hold", reason: "Customer asked to wait" })).status, 200); assert.match((await gate()).process.blocked.midline, /on hold/);
    const d = await ok(routes, "manager", "/api/manufacturing"); assert.strictEqual((await call(route, "manager", "/api/manufacturing", "POST", { action: "assign", planId: plan, userId: ids.inspector })).status, 409, `${d.next[plan]}`);
    assert.ok((await ok(notices, "inspector", "/api/complaints/notifications")).notifications.some((n: Any) => /PO-28 is on hold: Customer asked/.test(n.message) && n.href === `/orders?order=${order}`)); await change({ status: "active" }); assert.strictEqual((await orderNow()).status, before);
  });
  await check("An unshipped order is cancelled with a reason, and leaves nobody's list", async () => {
    assert.strictEqual((await change({ status: "completed", reason: "Not needed" })).status, 409); assert.strictEqual((await change({ status: "cancelled" })).status, 409); assert.strictEqual((await change({ status: "cancelled", reason: "Customer withdrew" })).status, 200);
    assert.strictEqual((await change({ status: "active" })).status, 409); assert.match((await orderNow()).notes, /Cancelled: Customer withdrew/); assert.strictEqual(await gate(), undefined);
    for (const who of ["inspector", "manager", "supervisor"]) assert.deepStrictEqual(homeTasks(await ok(work, who, "/api/operations?view=tasks")), []);
  });
  await check("A part-shipped order closes short, and its quantity cannot drop below what is used", async () => {
    order = (await orderOf("PO-29", 10)).body.order.id; line = (await orderNow()).items[0].id; await adminPool.query("DELETE FROM manufacturing_plans WHERE order_item_id=$1", [line]);
    const past = async (stage: string, extra: object) => { const id = await begin(stage, extra); await inspect(id); return decide(id, "approved"); }; await past("inline", {}); await past("midline", { samplingRuleType: "manual", samplingReason: "Sample", inspectedQuantity: 2, productionProgressPct: 100 }); clearance = (await past("final", { inspectedQuantity: 6 })).dispatchClearanceId; assert.strictEqual((await send(6)).status, 200);
    assert.strictEqual((await change({ items: [{ id: line, orderedQuantity: 5 }] })).status, 409); assert.strictEqual((await change({ status: "cancelled", reason: "Stop now" })).status, 409); assert.strictEqual((await change({ status: "completed", reason: "Customer accepts six" })).status, 200);
    const o = await orderNow(); assert.strictEqual(o.status, "completed"); assert.match(o.notes, /Closed 4 pieces short: Customer accepts six/);
  });
  await check("Lowering the quantity to what has shipped completes the order", async () => {
    order = (await orderOf("PO-30", 8)).body.order.id; line = (await orderNow()).items[0].id; await adminPool.query("UPDATE production_order_items SET final_qc_cleared_quantity=6,dispatched_quantity=6,status='in_production' WHERE id=$1", [line]); assert.strictEqual((await change({ items: [{ id: line, orderedQuantity: 6 }] })).status, 200); assert.strictEqual((await orderNow()).status, "completed");
  });
  await check("Products and customers can be corrected; one not in use cannot be ordered", async () => {
    await ok(editProduct, "admin", `/api/products/${product}`, "PATCH", { name: "Oak dining chair", finish: null, description: "Stackable", status: "inactive" }, product); const p = (await adminPool.query("SELECT name,finish,description,material FROM products WHERE id=$1", [product])).rows[0]; assert.deepStrictEqual(p, { name: "Oak dining chair", finish: null, description: "Stackable", material: "Oak" });
    await ok(editProduct, "admin", `/api/products/${product}`, "PATCH", { material: null }, product); assert.strictEqual((await adminPool.query("SELECT material FROM products WHERE id=$1", [product])).rows[0].material, null); const refused = await orderOf("PO-31", 5); assert.strictEqual(refused.status, 400); assert.match(refused.body.error, /no longer in use/);
    const c = (await adminPool.query("SELECT id FROM customers WHERE tenant_id=$1", [tenant])).rows[0].id; await ok(editCustomer, "admin", `/api/customers/${c}`, "PATCH", { name: "Oak Export GmbH", contactEmail: "buyer@example.test", phone: "", address: "Bremen", status: "active" }, c); assert.strictEqual((await call(editCustomer, "inspector", `/api/customers/${c}`, "PATCH", { name: "Nope", status: "active" }, c)).status, 403); assert.strictEqual((await adminPool.query("SELECT address FROM customers WHERE id=$1", [c])).rows[0].address, "Bremen");
  });
  await check("People were told about their own work, and can clear it; the activity log has it all", async () => {
    const list = async (who: string) => (await ok(notices, who, "/api/complaints/notifications")).notifications as Any[]; const text = (all: Any[]) => all.map((n) => n.message).join("|");
    assert.match(text(await list("manager")), /ready for your decision: 1 to repair/); assert.match(text(await list("supervisor")), /asked to repair RW-/); assert.match(text(await list("inspector")), /is repaired and ready to reinspect/); assert.match(text(await list("supervisor")), /cleared and can ship once packing is checked/); assert.ok((await list("manager")).every((n) => n.href));
    await ok(readNotices, "manager", "/api/complaints/notifications", "PATCH", { all: true }); assert.ok((await list("manager")).every((n) => n.read_at)); assert.ok((await list("inspector")).some((n) => !n.read_at));
    const log = await ok(audit, "manager", "/api/audit?q=PO-28&limit=50"); assert.ok(log.entries.some((e: Any) => e.action === "ORDER_STATUS_UPDATED" && e.changes.reason === "Customer withdrew" && e.changes.before.status)); assert.strictEqual((await call(audit, "supervisor", "/api/audit")).status, 403);
  });
  console.log(`\n  M27 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
