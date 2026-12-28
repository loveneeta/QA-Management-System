import assert from "node:assert";
import crypto from "node:crypto";
import { Duplex } from "node:stream";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { adminPool, withTenantContext } from "../src/db";
import { runAlertQueue } from "../src/lib/alerts/deliver";
import { sendMail, smtpConfig } from "../src/lib/alerts/smtp";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { hasPermission, ROLE_DEFINITIONS } from "../src/lib/auth/roles";
import { canOpenWorkspace } from "../src/lib/auth/workspace-access";
import { labelsPdf } from "../src/lib/dispatch/paper";
import { tell } from "../src/lib/notify";
import { operationsReady } from "../src/lib/operations/ready";
import { suggestedChecks } from "../src/lib/qc/checklist";
import { PATCH as editCategory } from "../src/app/api/categories/[id]/route";
import { GET as alerts, PATCH as setAlerts } from "../src/app/api/company/alerts/route";
import { PATCH as editReport } from "../src/app/api/complaints/details/route";
import { POST as addCustomer } from "../src/app/api/customers/route";
import { GET as paper } from "../src/app/api/dispatch/shipments/[id]/document/route";
import { PATCH as editShipment } from "../src/app/api/dispatch/shipments/[id]/route";
import { POST as ship } from "../src/app/api/dispatch/shipments/route";
import { POST as makeRoute } from "../src/app/api/manufacturing/route";
import { GET as labels } from "../src/app/api/orders/[id]/labels/route";
import { PATCH as editOrder } from "../src/app/api/orders/[id]/route";
import { GET as logs, POST as addLog } from "../src/app/api/production/route";
import { DELETE as dropLog, PATCH as editLog } from "../src/app/api/production/[id]/route";
import { GET as visits, POST as addVisit } from "../src/app/api/buyer-inspections/route";
import { PATCH as editVisit } from "../src/app/api/buyer-inspections/[id]/route";
import { GET as tools, POST as addTool } from "../src/app/api/tools/route";
import { PATCH as editTool, POST as calibrate } from "../src/app/api/tools/[id]/route";
import { POST as startInspection } from "../src/app/api/qc/inspections/route";
import { GET as lines } from "../src/app/api/qc/lines/route";
import { PATCH as editStep } from "../src/app/api/qc/polishing-sequences/[id]/route";
import { POST as addStep } from "../src/app/api/qc/polishing-sequences/route";
import { POST as addRework } from "../src/app/api/qc/rework/route";
import { PATCH as editRule } from "../src/app/api/qc/sampling-rules/[id]/route";
import { GET as rules, POST as addRule } from "../src/app/api/qc/sampling-rules/route";
import { POST as quality } from "../src/app/api/quality/route";
import { GET as scan } from "../src/app/api/scan/[id]/route";
import { PATCH as editUser } from "../src/app/api/users/[id]/route";

type Any = any;
type Handler = (req: NextRequest, ctx: Any) => Promise<Response>;
async function run() {
  console.log("\n  M28 — EDITING, ACCESS, CHECKLISTS AND THE NEW RECORDS\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), ids: Record<string, string> = {}, sessions: Record<string, string> = {}, c = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await c.query(sql, v)).rows[0].id as string;
  const people = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", other: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR", reporter: "EMPLOYEE_REPORTER", auditor: "AUDITOR" };
  let tenant = "", category = "", product = "", mug = "", order = "", line = "", mugLine = "", inspection = "", clearance = "";
  try {
    await c.query("BEGIN;"); await c.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M28 Tenant', $2, 'M28', 'active') RETURNING id`, [`M28_${runId}`, `m28-${runId}.test`]);
    for (const [n, r] of Object.entries(people)) { ids[n] = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled, phone) VALUES ($1, 'x', $2, 'active', false, '+91 98765 43210') RETURNING id`, [`m28_${n}_${runId}@test.internal`, `M28 ${n}`]); await c.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[n], r]); }
    category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'CH', 'Chairs') RETURNING id`, [tenant]); const drink = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'HD', 'Home Drink') RETURNING id`, [tenant]);
    product = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, 'CH-28', 'Oak chair', 'active') RETURNING id`, [tenant, category]); mug = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, 'MUG-28', 'Ceramic Coffee Mug', 'active') RETURNING id`, [tenant, drink]);
    const customer = await one(`INSERT INTO customers (tenant_id, code, name, address, status) VALUES ($1, 'C1', 'Oak Export', 'Hamburg', 'active') RETURNING id`, [tenant]);
    order = await one(`INSERT INTO production_orders (tenant_id, customer_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'PO-28', 'in_production', CURRENT_DATE + 9) RETURNING id`, [tenant, customer]);
    line = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status) VALUES ($1, $2, $3, 100, 'LOT-001', 'in_production') RETURNING id`, [tenant, order, product]); mugLine = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status) VALUES ($1, $2, $3, 50, 'LOT-002', 'pending_inline_qc') RETURNING id`, [tenant, order, mug]);
    inspection = await one(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, 'QC-28-1', $2, $3, $4, $5, 'inline', 'approved', 5, 5, 0, 0) RETURNING id`, [tenant, order, line, product, ids.inspector]);
    const final = await one(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, 'QC-28-2', $2, $3, $4, $5, 'final', 'approved', 20, 20, 0, 0) RETURNING id`, [tenant, order, line, product, ids.inspector]);
    clearance = await one(`INSERT INTO qc_dispatch_clearances (tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id, approved_by, cleared_quantity) VALUES ($1, 'DSP-28', $2, $3, $4, $5, $6, 20) RETURNING id`, [tenant, final, order, line, product, ids.manager]); await c.query("UPDATE production_order_items SET final_qc_cleared_quantity=20 WHERE id=$1", [line]);
    await c.query("COMMIT;");
  } catch (e) { await c.query("ROLLBACK;"); throw e; } finally { c.release(); }
  for (const [n, r] of Object.entries(people)) sessions[n] = (await createSession({ userId: ids[n], tenantId: tenant, roleId: r })).sessionId;
  const raw = (h: Handler, who: string, method: string, body?: unknown, id = "", query = "") => h(new NextRequest(`http://localhost:3000/x${query}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${sessions[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
  const call = async (...a: Parameters<typeof raw>) => { const r = await raw(...a); return { status: r.status, body: (await r.json()) as Any }; };
  const ok = async (...a: Parameters<typeof raw>) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.body).slice(0, 240)}`); return r.body; };
  const row = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows[0];
  const day = async (n: number) => (await row("SELECT (current_date+$1::int)::text d", [n])).d as string;

  const ready = await withTenantContext({ tenantId: tenant }, operationsReady);
  await check("Each role has what its job needs and nothing that belongs to another", async () => {
    const who = (p: string) => Object.keys(ROLE_DEFINITIONS).filter((r) => hasPermission(r, p)).sort();
    const expected: Record<string, string[]> = { "qc:approve": ["QA_MANAGER"], "company:manage_users": ["COMPANY_ADMIN"], "company:manage_settings": ["COMPANY_ADMIN"], "orders:end": ["COMPANY_ADMIN"], "customers:manage": ["COMPANY_ADMIN"], "customers:read": ["AUDITOR", "COMPANY_ADMIN", "PRODUCTION_SUPERVISOR", "QA_MANAGER"], "production:log": ["COMPANY_ADMIN", "PRODUCTION_SUPERVISOR", "QA_MANAGER"], "tools:manage": ["COMPANY_ADMIN", "QA_MANAGER"], "buyer:manage": ["COMPANY_ADMIN", "QA_MANAGER"], "audit:read_tenant": ["AUDITOR", "COMPANY_ADMIN", "QA_MANAGER"] };
    for (const [p, roles] of Object.entries(expected)) assert.deepStrictEqual(who(p), roles, p);
    for (const p of ROLE_DEFINITIONS.AUDITOR.permissions) assert.match(p, /read|view/, `auditor may only read: ${p}`); assert.deepStrictEqual(["/orders", "/products", "/customers", "/qc/inline", "/team", "/settings/activity", "/production", "/qc/tools"].filter((p) => canOpenWorkspace(p, "EMPLOYEE_REPORTER")), []);
  });
  await check("Those limits hold on the server too", async () => {
    assert.strictEqual((await call(addCustomer, "supervisor", "POST", { code: "X1", name: "Nope" })).status, 403); assert.strictEqual((await call(editOrder, "supervisor", "PATCH", { status: "cancelled", reason: "Not allowed" }, order)).status, 403); assert.strictEqual((await call(rules, "reporter", "GET")).status, 403);
    assert.strictEqual((await call(editUser, "admin", "PATCH", { roleId: "INTEGRATION_SERVICE" }, ids.other)).status, 400);
    const ask = { originalInspectionId: inspection, orderId: order, orderItemId: line, productId: product, defectCategory: "Finish", defectDescription: "Scratch on seat", severity: "minor", affectedQuantity: 1 }; assert.strictEqual((await call(addRework, "other", "POST", ask)).status, 403); assert.ok((await call(addRework, "inspector", "POST", ask)).status < 300);
  });
  await check("Checks suit the product: a mug is not checked for joints", async () => {
    const text = (name: string) => suggestedChecks(name, "inline").join(" "); assert.match(text("Ceramic Coffee Mug Home Drink"), /leak/); assert.match(text("LED Table Lamp"), /Lights up/); assert.match(text("Wool Beanie"), /Stitching/); assert.match(text("Teak side chair"), /wobble/); assert.match(text("Something new"), /Works as intended/);
    const id = (await ok(startInspection, "inspector", "POST", { stage: "inline", orderId: order, orderItemId: mugLine })).inspection.id, names = (await adminPool.query("SELECT DISTINCT item_name FROM qc_inspection_items WHERE inspection_id=$1", [id])).rows.map((r) => r.item_name).join("|"); assert.match(names, /leak/); assert.doesNotMatch(names, /Mortise|Fastener|Sanding/);
  });
  await check("Categories, sampling rules, polishing steps, suppliers and team members can be corrected", async () => {
    await ok(editCategory, "manager", "PATCH", { name: "Dining chairs" }, category); assert.strictEqual((await row("SELECT name FROM product_categories WHERE id=$1", [category])).name, "Dining chairs");
    const rule = (await ok(addRule, "manager", "POST", { name: "Ten", ruleType: "percentage", percentage: 10 })).rule.id; await ok(editRule, "manager", "PATCH", { name: "Twenty pieces", ruleType: "fixed_quantity", fixedQuantity: 20 }, rule); assert.deepStrictEqual(await row("SELECT name,fixed_quantity,percentage FROM qc_sampling_rules WHERE id=$1", [rule]), { name: "Twenty pieces", fixed_quantity: 20, percentage: null }); assert.strictEqual((await call(editRule, "inspector", "PATCH", { name: "No", ruleType: "manual" }, rule)).status, 403);
    const step = (await ok(addStep, "manager", "POST", { stepNumber: 1, stepName: "Sand", inspectionCriteria: "Smooth" })).step.id; await ok(editStep, "manager", "PATCH", { stepNumber: 1, stepName: "Fine sanding", inspectionCriteria: "Smooth, no dust" }, step); assert.strictEqual((await row("SELECT step_name FROM qc_polishing_sequences WHERE id=$1", [step])).step_name, "Fine sanding");
    const s = await ok(makeRoute, "manager", "POST", { action: "supplier", name: "Teak Mill" }); if (ready) await ok(makeRoute, "manager", "POST", { action: "supplier_edit", supplierId: s.id, name: "Teak Mill Ltd", contact: "Ravi" }); if (ready) assert.strictEqual((await row("SELECT contact FROM manufacturing_suppliers WHERE id=$1", [s.id])).contact, "Ravi");
    await ok(editUser, "admin", "PATCH", { fullName: "M28 Other Renamed", phone: "" }, ids.other); assert.deepStrictEqual(await row("SELECT full_name,phone FROM users WHERE id=$1", [ids.other]), { full_name: "M28 Other Renamed", phone: null });
  });
  if (ready) await check("A route can be changed until work starts, and hardware until it is checked", async () => {
    const supplier = (await row("SELECT id FROM manufacturing_suppliers WHERE tenant_id=$1", [tenant])).id, bed = (await adminPool.query("INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 5, 'pending_inline_qc') RETURNING id", [tenant, order, product])).rows[0].id;
    const plan = (await ok(makeRoute, "admin", "POST", { action: "plan", orderItemId: bed, routing: { sourcing: "in_house", entryStage: "raw_material" } })).id; await ok(makeRoute, "admin", "POST", { action: "replan", planId: plan, routing: { sourcing: "outsource", entryStage: "supplier", supplierId: supplier } });
    assert.deepStrictEqual(await row("SELECT m.steps[1] first,i.status FROM manufacturing_plans m JOIN production_order_items i ON i.id=m.order_item_id WHERE m.id=$1", [plan]), { first: "supplier_qc", status: "in_production" });
    const lot = { action: "hardware", planId: plan, kind: "screw", itemName: "Screw", supplierId: supplier, batch: "S1", quantity: 100, specification: "M6" }, id = (await ok(makeRoute, "admin", "POST", lot)).id; await ok(makeRoute, "admin", "POST", { ...lot, hardwareId: id, quantity: 250 }); assert.strictEqual((await row("SELECT quantity FROM manufacturing_hardware WHERE id=$1", [id])).quantity, 250);
    assert.strictEqual((await call(makeRoute, "admin", "POST", { action: "replan", planId: plan, routing: { sourcing: "in_house", entryStage: "assembly" } })).status, 409); await ok(makeRoute, "admin", "POST", { action: "hardware_remove", planId: plan, hardwareId: id }); await adminPool.query("DELETE FROM manufacturing_plans WHERE id=$1", [plan]); await adminPool.query("DELETE FROM production_order_items WHERE id=$1", [bed]);
  });
  await check("Complaints and CAPAs can be corrected by the right people, with the old text kept", async () => {
    const complaint = (await adminPool.query("INSERT INTO quality_cases (tenant_id, kind, title, description, status, reporter_id, defect_code) VALUES ($1, 'complaint', 'Loose leg', 'Moves', 'new', $2, 'STD-STRUCTURE') RETURNING id", [tenant, ids.reporter])).rows[0].id, fix = { id: complaint, title: "Loose back leg", description: "Back left leg moves", defectCode: "STD-ASSEMBLY" };
    assert.strictEqual((await call(editReport, "inspector", "PATCH", fix)).status, 404); await ok(editReport, "reporter", "PATCH", fix); await adminPool.query("UPDATE quality_cases SET status='assigned' WHERE id=$1", [complaint]); assert.strictEqual((await call(editReport, "reporter", "PATCH", fix)).status, 409); await ok(editReport, "manager", "PATCH", { ...fix, title: "Loose leg, back left" });
    assert.strictEqual((await row("SELECT count(*)::int n FROM quality_case_events WHERE case_id=$1 AND action='details_changed'", [complaint])).n, 2);
    const capa = (await ok(quality, "manager", "POST", { action: "create", kind: "capa", title: "Glue process", description: "Joints open" })).case.id; await ok(quality, "manager", "POST", { action: "editCase", id: capa, title: "Glue and clamp process", description: "Joints open after a week", dueDate: await day(9) }); assert.strictEqual((await row("SELECT title FROM quality_cases WHERE id=$1", [capa])).title, "Glue and clamp process");
    await ok(quality, "manager", "POST", { action: "addAction", id: capa, description: "Train team", ownerId: ids.supervisor, dueDate: await day(3) }); const action = (await row("SELECT id FROM quality_case_actions WHERE case_id=$1", [capa])).id; await ok(quality, "manager", "POST", { action: "editAction", id: action, description: "Train both teams", ownerId: ids.inspector, dueDate: await day(5) }); assert.strictEqual((await row("SELECT owner_id FROM quality_case_actions WHERE id=$1", [action])).owner_id, ids.inspector); assert.strictEqual((await call(quality, "supervisor", "POST", { action: "editAction", id: action, description: "Nope", ownerId: ids.supervisor, dueDate: await day(5) })).status, 403);
  });
  let shipment = "";
  await check("Lot labels carry a code that opens the lot, and a scan shows its next step", async () => {
    const r = await raw(labels, "inspector", "GET", undefined, order); assert.strictEqual(r.headers.get("content-type"), "application/pdf"); assert.strictEqual((await PDFDocument.load(await r.arrayBuffer())).getPageCount(), 1);
    const many = await labelsPdf("Noble", Array.from({ length: 17 }, (_, i) => ({ url: `https://x.test/scan/${i}`, product: "चेयर Chair", sku: "S", order: "PO", batch: `LOT-${i}`, quantity: 5000, due: null }))); assert.strictEqual((await PDFDocument.load(many)).getPageCount(), 3);
    assert.match((await ok(scan, "inspector", "GET", undefined, line)).next.label, /^Open repair RW-/); await adminPool.query("UPDATE rework_orders SET rework_status='closed' WHERE tenant_id=$1", [tenant]);
    const s = await ok(scan, "inspector", "GET", undefined, line); assert.strictEqual(s.lot.batch_number, "LOT-001"); assert.strictEqual(s.next.label, "Go to Midline QC"); assert.strictEqual(s.next.href, "/workspace/midline_qc?q=PO-28%20LOT-001"); assert.deepStrictEqual((await ok(lines, "inspector", "GET", undefined, "", "?q=PO-28%20LOT-001")).lines.map((l: Any) => l.id), [line]); assert.strictEqual((await call(scan, "reporter", "GET", undefined, line)).status, 403); assert.strictEqual((await call(scan, "inspector", "GET", undefined, crypto.randomUUID())).status, 404);
  });
  await check("Delivery note and packing list print, and shipment papers can be corrected", async () => {
    shipment = (await ok(ship, "supervisor", "POST", { clearanceId: clearance, quantityShipped: 12, carrierName: "Maersk" })).shipment.id;
    for (const q of ["", "?type=packing"]) { const r = await raw(paper, "supervisor", "GET", undefined, shipment, q); assert.strictEqual(r.status, 200); assert.ok((await PDFDocument.load(await r.arrayBuffer())).getPageCount() === 1); }
    await ok(editShipment, "supervisor", "PATCH", { carrierName: "DHL", waybillOrTracking: "W-1", destinationAddress: "Bremen" }, shipment); assert.deepStrictEqual(await row("SELECT carrier_name,waybill_or_tracking,quantity_shipped FROM qc_dispatch_shipments WHERE id=$1", [shipment]), { carrier_name: "DHL", waybill_or_tracking: "W-1", quantity_shipped: 12 }); assert.strictEqual((await call(editShipment, "inspector", "PATCH", { carrierName: "X" }, shipment)).status, 403);
  });
  await check("Mail is sent over the real protocol and bad addresses are refused", async () => {
    const said: string[] = []; const server = () => { const s = new Duplex({ read() {}, write(chunk, _e, done) { const t = String(chunk); said.push(t); done(); setImmediate(() => s.push(t.startsWith("EHLO") ? "250-hello\r\n250 AUTH LOGIN\r\n" : t.startsWith("AUTH") || said.length === 3 ? "334 x\r\n" : said.length === 4 ? "235 ok\r\n" : t.startsWith("DATA") ? "354 go\r\n" : "250 ok\r\n")); } }); setImmediate(() => s.push("220 ready\r\n")); return s; };
    const cfg = smtpConfig({ SMTP_HOST: "h", SMTP_USER: "u@x.test", SMTP_PASSWORD: "p" } as Any)!; await sendMail(cfg, { to: "a@b.test", subject: "नमस्ते\r\nBcc: evil@x.test", text: "Hello" }, server); const all = said.join(""); assert.match(all, /RCPT TO:<a@b\.test>/); assert.doesNotMatch(all, /Bcc/); await assert.rejects(sendMail(cfg, { to: "a@b.test>\r\nRCPT TO:<c@d.test", subject: "", text: "" }, server), /Invalid email/); assert.strictEqual(smtpConfig({} as Any), null);
  });
  if (!ready) {
    await check("Before the database update the new records say so, and nothing else breaks", async () => { for (const h of [logs, tools, visits] as Handler[]) { const r = await call(h, "manager", "GET"); assert.strictEqual(r.status, 409); assert.match(r.body.error, /one database update/); } assert.strictEqual((await ok(alerts, "admin", "GET")).databaseReady, false); assert.strictEqual(await runAlertQueue(tenant, { mail: async () => {} }), 0); });
    console.log("  [SKIP] 5 checks need the database update: npm run db:migrate:operations");
  } else {
    await check("Daily production is logged, corrected and capped, and drives midline", async () => {
      const add = (quantity: number, date: string, who = "supervisor", item = line) => call(addLog, who, "POST", { orderItemId: item, date, quantity }); assert.strictEqual((await add(10, await day(0), "inspector")).status, 403); assert.strictEqual((await add(10, await day(1))).status, 400); assert.strictEqual((await add(5, await day(0), "supervisor", mugLine)).status, 409, "inline not cleared");
      const id = (await add(30, await day(-1))).body.id; assert.strictEqual((await add(80, await day(0))).status, 409); await ok(editLog, "supervisor", "PATCH", { date: await day(0), quantity: 40, notes: "Two shifts" }, id); const extra = (await add(5, await day(0))).body.id; await ok(dropLog, "supervisor", "DELETE", undefined, extra);
      const data = await ok(logs, "inspector", "GET"); assert.strictEqual(data.lines.find((l: Any) => l.id === line).made, 40); assert.strictEqual((await ok(lines, "manager", "GET")).lines.find((l: Any) => l.id === line).made, 40);
      const many = await call(startInspection, "inspector", "POST", { stage: "midline", orderId: order, orderItemId: line, samplingRuleType: "manual", samplingReason: "Sample", inspectedQuantity: 41, productionProgressPct: 100 }); assert.strictEqual(many.status, 400); assert.match(many.body.error, /40 pieces/); const good = await ok(startInspection, "inspector", "POST", { stage: "midline", orderId: order, orderItemId: line, samplingRuleType: "manual", samplingReason: "Sample", inspectedQuantity: 8 }); assert.strictEqual((await row("SELECT production_progress_pct p FROM qc_inspections WHERE id=$1", [good.inspection.id])).p, 40);
    });
    await check("Measuring tools show when they are overdue, failed or fine", async () => {
      const id = (await ok(addTool, "manager", "POST", { code: "cal-01", name: "Caliper", intervalDays: 180 })).id, state = async () => (await ok(tools, "inspector", "GET")).tools[0].state; assert.strictEqual(await state(), "never"); assert.strictEqual((await call(addTool, "manager", "POST", { code: "CAL-01", name: "Again", intervalDays: 1 })).status, 409); assert.strictEqual((await call(addTool, "inspector", "POST", { code: "X", name: "Tape", intervalDays: 1 })).status, 403);
      const cal = async (ago: number, result = "pass") => ok(calibrate, "manager", "POST", { calibratedOn: await day(-ago), result, doneBy: "Lab" }, id); await cal(200); assert.strictEqual(await state(), "overdue"); await cal(10); assert.strictEqual(await state(), "ok"); await cal(0, "fail"); assert.strictEqual(await state(), "failed"); await ok(editTool, "manager", "PATCH", { name: "Caliper 150", intervalDays: 90, active: false }, id); assert.strictEqual(await state(), "retired");
    });
    await check("A planned buyer inspection holds shipping until it passes", async () => {
      const id = (await ok(addVisit, "manager", "POST", { orderNumber: "po-28", inspector: "Anna", agency: "SGS", plannedOn: await day(1) })).id, send = () => call(ship, "supervisor", "POST", { clearanceId: clearance, quantityShipped: 4, carrierName: "DHL" }); assert.match((await send()).body.error, /still waiting/); assert.strictEqual((await call(addVisit, "manager", "POST", { orderNumber: "PO-28", inspector: "Bo" })).status, 409); assert.strictEqual((await call(editVisit, "supervisor", "PATCH", { inspector: "Anna", result: "passed", inspectedOn: await day(0) }, id)).status, 403);
      assert.strictEqual((await call(editVisit, "manager", "PATCH", { inspector: "Anna", result: "passed" }, id)).status, 400); await ok(editVisit, "manager", "PATCH", { inspector: "Anna", result: "failed", inspectedOn: await day(0), notes: "Scratches found" }, id); assert.match((await send()).body.error, /failed/); await ok(editVisit, "manager", "PATCH", { inspector: "Anna", result: "passed", inspectedOn: await day(0), reportNo: "R-9" }, id); assert.strictEqual((await send()).status, 200);
      assert.strictEqual((await call(editShipment, "supervisor", "PATCH", { packing: [{ cartons: 5, perCarton: 2 }] }, shipment)).status, 400); await ok(editShipment, "supervisor", "PATCH", { packing: [{ cartons: 5, perCarton: 2, grossKg: 8 }, { cartons: 1, perCarton: 2 }], vehicle: "RJ-19" }, shipment); assert.strictEqual((await raw(paper, "supervisor", "GET", undefined, shipment, "?type=packing")).status, 200);
    });
    await check("Alerts go once, only when switched on, only to the right person, and retry after a failure", async () => {
      const mails: string[] = [], texts: string[] = [], notice = (n: number) => withTenantContext({ tenantId: tenant }, (x) => tell(x, tenant, ids.manager, { users: [ids.inspector] }, `Work ${n}`, { type: "inspection", id: inspection }, `t${n}`)); await adminPool.query("UPDATE quality_notifications SET sent_at=now() WHERE tenant_id=$1", [tenant]); await notice(1); let broken = false; const senders = { mail: async (m: { to: string; text: string }) => { if (broken) throw new Error("down"); mails.push(`${m.to}|${m.text}`); }, whatsapp: async (to: string, t: string) => { texts.push(`${to}|${t}`); } };
      assert.strictEqual(await runAlertQueue(tenant, senders), 0, "off by default"); assert.strictEqual((await call(setAlerts, "manager", "PATCH", { email: true, whatsapp: false })).status, 403); assert.strictEqual((await call(setAlerts, "admin", "PATCH", { email: true, whatsapp: false })).status, 409, "mail account missing");
      await adminPool.query(`UPDATE companies SET settings='{"alerts":{"email":true,"whatsapp":true}}' WHERE id=$1`, [tenant]); assert.strictEqual(await runAlertQueue(tenant, senders), 1); assert.strictEqual(await runAlertQueue(tenant, senders), 0); assert.ok(mails[0].startsWith(`m28_inspector_${runId}@`) && /Work 1/.test(mails[0])); assert.strictEqual(texts[0], "919876543210|Work 1");
      await adminPool.query(`UPDATE companies SET settings='{"alerts":{"email":true}}' WHERE id=$1`, [tenant]); await notice(2); broken = true; await runAlertQueue(tenant, senders); assert.strictEqual((await row("SELECT sent_at IS NULL AND send_attempts=1 waiting FROM quality_notifications WHERE tenant_id=$1 AND message='Work 2'", [tenant])).waiting, true); broken = false; await runAlertQueue(tenant, senders); assert.ok(mails.some((m) => /Work 2/.test(m)));
    });
  }
  console.log(`\n  M28 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
