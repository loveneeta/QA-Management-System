import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { parseDxf } from "../src/lib/cad/dxf";
import { summarizePieces, type PieceItem } from "../src/lib/qc/pieces";
import { rate } from "../src/lib/reports/metrics";
import { GET as dashboard } from "../src/app/api/reports/dashboard/route";
import { GET as reportList } from "../src/app/api/reports/inspections/route";
import { POST as exportReport } from "../src/app/api/reports/export/route";
import { GET as quality, POST as qualityPost } from "../src/app/api/quality/route";
import { GET as jobs, POST as queueJob } from "../src/app/api/quality/exports/route";
import { POST as scan } from "../src/app/api/quality/scan/route";
import { PATCH as complaintPatch } from "../src/app/api/complaints/route";
import { POST as createOrder } from "../src/app/api/orders/route";
import { PATCH as patchOrder } from "../src/app/api/orders/[id]/route";
import { POST as createInspection } from "../src/app/api/qc/inspections/route";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { GET as drawingsGet, POST as drawingsPost } from "../src/app/api/products/[id]/drawings/route";

const PASSWORD = "M21TestPass!2026";
const at = (id: string) => ({ params: Promise.resolve({ id }) });
type Any = any;

async function run() {
  console.log("\n  M21 — WORKFLOW AUDIT: REPORTS, CAPA, COMPLAINTS, ORDERS, FINAL QC, CAD\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void> | void) {
    try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (err) { console.error(`  [FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), hash = await hashPassword(PASSWORD), client = await adminPool.connect();
  const one = async (sql: string, values: unknown[]) => (await client.query(sql, values)).rows[0].id as string;
  let tenant = "", manager = "", manager2 = "", inspector = "", admin = "", table = "", chair = "", order = "", tableLine = "", chairLine = "", finalLine = "", supplier = "";
  const complaints: string[] = [];
  try {
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M21', 'active') RETURNING id`, [`M21_${runId}`, `M21 Tenant ${runId}`, `m21-${runId}.test`]);
    const user = async (name: string, role: string) => { const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m21_${name}_${runId}@test.internal`, hash, `M21 ${name}`]);
      await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, id, role]); return id; };
    manager = await user("manager", "QA_MANAGER"); manager2 = await user("manager2", "QA_MANAGER"); inspector = await user("inspector", "QA_INSPECTOR"); admin = await user("admin", "COMPANY_ADMIN");
    const category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Furniture') RETURNING id`, [tenant, `C-${runId}`]);
    const product = (sku: string) => one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, $3, $4, 'active') RETURNING id`, [tenant, category, `${sku}-${runId}`, sku]);
    table = await product("TABLE"); chair = await product("CHAIR");
    order = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'in_production', CURRENT_DATE + 14) RETURNING id`, [tenant, `PO-${runId}`]);
    const item = (p: string, n: number) => one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, $4, 'in_production') RETURNING id`, [tenant, order, p, n]);
    tableLine = await item(table, 100); chairLine = await item(chair, 50); finalLine = await item(chair, 10);
    let n = 0;
    const inspection = (line: string, p: string, stage: string, status: string, [q, a, r, x]: number[], daysAgo: number, reinspection = false) => one(
      `INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, is_reinspection, created_at, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now() - interval '100 days', ${status === "in_progress" ? "NULL" : `now() - interval '${daysAgo} days'`}) RETURNING id`,
      [tenant, `QC-${runId}-${++n}`, order, line, p, inspector, stage, status, q, a, r, x, reinspection]);
    await inspection(tableLine, table, "inline", "approved", [5, 5, 0, 0], 10);
    const midline = await inspection(tableLine, table, "midline", "rework_required", [20, 15, 4, 1], 5);
    await inspection(tableLine, table, "midline", "rejected", [4, 3, 0, 1], 2, true);
    await inspection(chairLine, chair, "inline", "in_progress", [5, 0, 0, 0], 0);
    await inspection(chairLine, chair, "midline", "approved", [10, 10, 0, 0], 60);
    for (let i = 0; i < 5; i++) await client.query(`INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended) VALUES ($1, $2, $3, 'SURF', 'Surface', 'minor', 'Scratch', $4)`, [tenant, midline, i + 1, i ? "rework" : "scrap_reject"]);
    // The line used for Final QC has already been through inline and midline.
    await inspection(finalLine, chair, "inline", "approved", [5, 5, 0, 0], 200); await inspection(finalLine, chair, "midline", "approved", [5, 5, 0, 0], 199);
    for (const status of ["in_progress", "under_review", "resolved"]) complaints.push(await one(`INSERT INTO quality_cases (tenant_id, kind, title, description, status, product_id, order_id, reporter_id, owner_id, due_date, corrective_action)
      VALUES ($1, 'complaint', $2, 'From a customer', $3, $4, $5, $6, $6, CURRENT_DATE - 3, 'First repair') RETURNING id`, [tenant, `Complaint ${status}`, status, table, order, inspector]));
    supplier = await one(`INSERT INTO manufacturing_suppliers (tenant_id, name, created_by) VALUES ($1, 'Outside workshop', $2) RETURNING id`, [tenant, manager]);
    await client.query("COMMIT;");
  } catch (err) { await client.query("ROLLBACK;"); throw err; } finally { client.release(); }
  const session = async (userId: string, roleId: string) => (await createSession({ userId, tenantId: tenant, roleId })).sessionId;
  const sManager = await session(manager, "QA_MANAGER"), sAdmin = await session(admin, "COMPANY_ADMIN"), sInspector = await session(inspector, "QA_INSPECTOR"), sManager2 = await session(manager2, "QA_MANAGER");
  const rq = (path: string, method = "GET", body?: unknown, s = sManager) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json = async (r: Response): Promise<{ status: number; body: Any }> => ({ status: r.status, body: await r.json() });
  const rows = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows as Any[];
  const from = new Date(Date.now() - 30 * 864e5).toISOString();

  await check("30-day figures match the hand calculation and leave out unfinished work", async () => {
    const { body } = await json(await dashboard(rq(`/api/reports/dashboard?from=${from}`)));
    // Pieces 5+20=25. Good first time 5+15=20. Repair 4. Rejected 1, plus 1 after reinspection = 2. Defects 5.
    assert.deepStrictEqual(body.kpis.rates, { firstPassYield: 80, reworkRate: 16, rejectionRate: 8, defectRate: 20, totalDefects: 5 });
    assert.strictEqual(body.kpis.inspections.total_inspected_qty, 25); assert.strictEqual(body.kpis.inspections.total_accepted_qty, 23);
    assert.strictEqual(body.kpis.inspections.in_progress_count, 1);
  });
  await check("The period applies to stages, products and inspectors too", async () => {
    const { body } = await json(await dashboard(rq(`/api/reports/dashboard?from=${from}`)));
    assert.deepStrictEqual(body.stageMetrics.map((s: Any) => [s.stage, s.inspectedQty, s.fpy, s.rejectionRate]), [["inline", 5, 100, 0], ["midline", 20, 75, 10]]);
    assert.strictEqual(body.productPerformance.length, 1);
    assert.strictEqual(body.inspectorPerformance[0].inspectionsCompleted, 3);
  });
  await check("Several defects on one inspection do not multiply its pieces", async () => {
    const p = (await json(await dashboard(rq(`/api/reports/dashboard?from=${from}`)))).body.productPerformance[0];
    assert.strictEqual(p.total_inspected_qty, 25); assert.strictEqual(p.defects_count, 5);
  });
  await check("The stage filter changes every figure, and empty periods say no data", async () => {
    const midline = (await json(await dashboard(rq(`/api/reports/dashboard?from=${from}&stage=midline`)))).body;
    assert.strictEqual(midline.kpis.rates.firstPassYield, 75); assert.strictEqual(midline.stageMetrics.length, 1);
    const none = (await json(await dashboard(rq(`/api/reports/dashboard?from=${new Date().toISOString()}`)))).body;
    assert.strictEqual(none.kpis.rates.firstPassYield, null); assert.strictEqual(rate(0, 0), null);
    assert.strictEqual((await dashboard(rq("/api/reports/dashboard?from=nonsense"))).status, 400);
  });
  await check("Exported KPI figures equal the screen", async () => {
    const { body } = await json(await exportReport(rq("/api/reports/export", "POST", { format: "csv", reportType: "kpi_summary", from })));
    const line = body.content.split("\r\n").find((l: string) => l.startsWith('"midline"'));
    assert.strictEqual(line, '"midline","2","20","18","4","2","15","75","20","10"');
  });
  await check("Report search finds an order number", async () => {
    const { body } = await json(await reportList(rq(`/api/reports/inspections?sku=PO-${runId}`)));
    assert.ok(body.total >= 5); assert.strictEqual((await json(await reportList(rq("/api/reports/inspections?sku=%25zzz")))).body.total, 0);
  });
  await check("CAPA analytics use the same definitions as Reports", async () => {
    const { body } = await json(await quality(rq("/api/quality?kind=capa")));
    const sum = (k: string) => body.trends.reduce((n: number, r: Any) => n + r[k], 0);
    assert.deepStrictEqual([sum("inspected"), sum("rework"), sum("rejected")], [35, 4, 2]);
    assert.strictEqual(body.productRates.find((r: Any) => r.sku === `TABLE-${runId}`).pieces, 25);
  });
  await check("Overdue complaints are listed and alerted; resolved ones are not", async () => {
    const { body } = await json(await quality(rq("/api/quality?kind=capa")));
    assert.deepStrictEqual(body.overdue.map((c: Any) => c.title).sort(), ["Complaint in_progress", "Complaint under_review"]);
    await scan(rq("/api/quality/scan", "POST"));
    const alerts = await rows("SELECT message FROM quality_notifications WHERE tenant_id=$1 AND user_id=$2 AND kind='capa_overdue'", [tenant, manager]);
    assert.strictEqual(alerts.length, 2); assert.ok(alerts.every((a) => a.message.startsWith("Overdue complaint:")));
  });
  await check("Product export is ready without waiting for a scheduled job", async () => {
    assert.strictEqual((await queueJob(rq("/api/quality/exports", "POST"))).status, 202);
    const list = (await json(await jobs(rq("/api/quality/exports")))).body.jobs; assert.strictEqual(list[0].status, "completed");
    const csv = await (await jobs(rq(`/api/quality/exports?id=${list[0].id}`))).text(); assert.ok(csv.includes(`"TABLE-${runId}","3","25","2","4","5","3"`), csv);
  });
  await check("Complaints cannot skip their workflow through the CAPA endpoint", async () => {
    const r = await json(await qualityPost(rq("/api/quality", "POST", { action: "update", id: complaints[2], status: "closed", effectiveness: "Skipping", password: PASSWORD })));
    assert.strictEqual(r.status, 400); assert.match(r.body.error, /complaint workflow/);
  });
  await check("An invalid complaint can be closed from review, with a reason and signature", async () => {
    const body = { id: complaints[1], status: "closed" };
    assert.strictEqual((await complaintPatch(rq("/api/complaints", "PATCH", { ...body, password: PASSWORD }))).status, 400);
    assert.strictEqual((await complaintPatch(rq("/api/complaints", "PATCH", { ...body, effectiveness: "Duplicate of another complaint", password: PASSWORD }))).status, 200);
  });
  await check("A reopened complaint needs a new correction before it is resolved again", async () => {
    const id = complaints[2], move = (status: string, extra: object = {}) => complaintPatch(rq("/api/complaints", "PATCH", { id, status, ...extra }));
    assert.strictEqual((await move("reopened", { note: "Scratch came back" })).status, 200);
    assert.strictEqual((await rows("SELECT corrective_action FROM quality_cases WHERE id=$1", [id]))[0].corrective_action, null);
    await adminPool.query("UPDATE quality_cases SET status='awaiting_qc' WHERE id=$1", [id]);
    assert.strictEqual((await move("resolved")).status, 400); assert.strictEqual((await move("resolved", { correctiveAction: "Changed the packing" })).status, 200);
  });

  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const orderBody = (orderNumber: string, routing: object) => ({ orderNumber, targetDispatchDate: day(20), priority: "standard", items: [{ productId: table, orderedQuantity: 10, routing }],
    stageDates: { assembly_fit: day(5), polishing: day(8), packing: day(15), dispatch: day(20) }, stageAssignees: { assembly_fit: inspector, polishing: inspector, packing: manager, dispatch: admin } });
  await check("Order mistakes are explained, and supplier-made orders do not wait for inline", async () => {
    const inHouse = { sourcing: "in_house", entryStage: "assembly", supplierId: "", finishInHouse: false }, outside = { sourcing: "outsource", entryStage: "supplier", supplierId: supplier, finishInHouse: false };
    const a = await json(await createOrder(rq("/api/orders", "POST", orderBody(`N1-${runId}`, inHouse), sAdmin))); assert.strictEqual(a.status, 201, JSON.stringify(a.body)); assert.strictEqual(a.body.order.status, "pending_inline_qc");
    const again = await json(await createOrder(rq("/api/orders", "POST", orderBody(`N1-${runId}`, inHouse), sAdmin))); assert.strictEqual(again.status, 409); assert.match(again.body.error, /already in use/);
    const b = await json(await createOrder(rq("/api/orders", "POST", orderBody(`N2-${runId}`, outside), sAdmin))); assert.strictEqual(b.status, 201, JSON.stringify(b.body)); assert.strictEqual(b.body.order.status, "in_production");
    const patch = (status: string) => patchOrder(rq(`/api/orders/${a.body.order.id}`, "PATCH", { status }, sAdmin), at(a.body.order.id));
    assert.strictEqual((await patch("in_production")).status, 400, "nobody can skip inline by setting a status");
    assert.strictEqual((await patch("on_hold")).status, 200);
    const start = await json(await createInspection(rq("/api/qc/inspections", "POST", { stage: "raw_material", orderId: a.body.order.id, orderItemId: a.body.order.items[0].id, inspectedQuantity: 1 }, sInspector)));
    assert.strictEqual(start.status, 409); assert.match(start.body.error, /on hold/);
    assert.strictEqual((await json(await patch("active"))).body.order.status, "pending_inline_qc");
  });

  const startFinal = (n: number) => createInspection(rq("/api/qc/inspections", "POST", { stage: "final", orderId: order, orderItemId: finalLine, inspectedQuantity: n }, sInspector));
  await check("Final QC records scrap and repairs, and never clears more than was ordered", async () => {
    const first = (await json(await startFinal(10))).body.inspection.id;
    assert.strictEqual((await startFinal(1)).status, 409, "all ten pieces are already being checked");
    await adminPool.query("UPDATE qc_inspections SET status='submitted',accepted_quantity=7,rework_quantity=2,rejected_quantity=1 WHERE id=$1", [first]);
    const decision = await json(await approve(rq(`/api/qc/inspections/${first}/approve`, "POST", { decision: "approved", password: PASSWORD, packagingVerified: true, labelingVerified: true, customerRequirementsVerified: true }, sManager2), at(first)));
    assert.strictEqual(decision.status, 200, decision.body.error);
    assert.strictEqual(decision.body.createdReworkIds.length, 1); assert.strictEqual(decision.body.createdRejectionIds.length, 1);
    const [r] = await rows("SELECT (SELECT affected_quantity FROM rework_orders WHERE id=$1) rework,(SELECT quantity FROM qc_rejections WHERE id=$2) scrap,(SELECT final_qc_cleared_quantity FROM production_order_items WHERE id=$3) cleared", [decision.body.createdReworkIds[0], decision.body.createdRejectionIds[0], finalLine]);
    assert.deepStrictEqual(r, { rework: 2, scrap: 1, cleared: 7 });
    // Ten ordered, seven cleared, two in repair: only the replacement for the scrapped piece is left.
    assert.strictEqual((await startFinal(2)).status, 409); assert.strictEqual((await startFinal(1)).status, 201);
  });

  await check("DXF reader follows nested, turned and mirrored blocks, curves and layers", () => {
    const e = (...p: (string | number)[]) => p.join("\n");
    const dxf = e(0, "SECTION", 2, "HEADER", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "TABLES", 0, "LAYER", 2, "OFF", 70, 0, 62, -7, 0, "ENDSEC",
      0, "SECTION", 2, "BLOCKS", 0, "BLOCK", 2, "BAR", 10, 0, 20, 0, 0, "LINE", 8, 0, 10, 0, 20, 0, 11, 10, 21, 0, 0, "ENDBLK", 0, "BLOCK", 2, "OUTER", 10, 0, 20, 0, 0, "INSERT", 8, 0, 2, "BAR", 10, 5, 20, 0, 0, "INSERT", 8, 0, 2, "OUTER", 10, 0, 20, 0, 0, "ENDBLK", 0, "ENDSEC",
      0, "SECTION", 2, "ENTITIES", 0, "INSERT", 8, "PART", 2, "OUTER", 10, 100, 20, 100, 41, 2, 50, 90, 0, "LINE", 8, "OFF", 10, 0, 20, 0, 11, 9999, 21, 0,
      0, "LWPOLYLINE", 8, "PART", 70, 0, 10, 0, 20, 0, 42, 1, 10, 20, 20, 0, 0, "ENDSEC", 0, "EOF");
    const p = parseDxf(dxf);
    assert.strictEqual(p.units, "mm"); assert.deepStrictEqual(p.layers, ["PART"]);
    const [bar, arc] = p.shapes as Any[];
    // x runs 5..15 inside the block, doubled to 10..30, turned 90 degrees, moved to (100,100).
    assert.deepStrictEqual(bar.points.map((q: number[]) => q.map((v) => Math.round(v))), [[100, 110], [100, 130]]);
    assert.ok(Math.abs(Math.min(...arc.points.map((q: number[]) => q[1])) + 10) < 0.05, "a bulge of 1 is a half circle below the chord");
    assert.ok(p.warnings.some((w) => /nested blocks/.test(w)), "a block that contains itself must not loop");
    assert.throws(() => parseDxf("AC1032 binary"), /DWG/);
  });
  await check("Unreadable drawings and repeated versions are refused with a reason", async () => {
    const up = (extra: object) => drawingsPost(rq(`/api/products/${table}/drawings`, "POST", { drawingNumber: "D-1", title: "Table", version: "v1.0", fileName: "a.pdf", fileBase64: Buffer.from("%PDF-1.4").toString("base64"), ...extra }), at(table));
    assert.match((await json(await up({ fileName: "a.dwg" }))).body.error, /Save As/); assert.strictEqual((await up({ fileName: "a.png" })).status, 400);
    assert.strictEqual((await up({})).status, 201); assert.strictEqual((await up({})).status, 409);
    const list = await json(await drawingsGet(rq(`/api/products/${table}/drawings`), at(table))); assert.ok(!JSON.stringify(list.body).includes("fileBase64"), "the list must not carry the files");
  });
  await check("Piece totals come from checks and defects", () => {
    const item = (piece_number: number, patch: Partial<PieceItem> = {}): PieceItem => ({ id: String(piece_number), piece_number, item_name: "Joint", item_type: "checklist", result: "pass", reviewed: true, measured_value: null, nominal_value: null, tolerance_mm: null, ...patch });
    const s = summarizePieces(5, [item(1), item(2, { result: "fail" }), item(3), item(4, { reviewed: false }), item(5)], [{ piece_number: 3, action_recommended: "scrap_reject" }, { piece_number: 5, action_recommended: "concession" }]);
    assert.deepStrictEqual([s.accepted, s.rework, s.rejected, s.pending, s.undescribed], [2, 1, 1, 1, [2]]);
  });

  console.log(`\n  M21: ${passed} passed, ${failed} failed\n`);
  await adminPool.end().catch(() => {}); process.exit(failed ? 1 : 0);
}
run().catch((err) => { console.error(err); process.exit(1); });
