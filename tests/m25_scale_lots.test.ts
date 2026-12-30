import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { planLots } from "../src/lib/orders/lots";
import ExcelJS from "exceljs";
import { GET as products } from "../src/app/api/products/route";
import { POST as importProducts } from "../src/app/api/products/import/route";
import { GET as orders, POST as createOrder } from "../src/app/api/orders/route";
import { GET as lines } from "../src/app/api/qc/lines/route";
import { GET as lookup } from "../src/app/api/quality/lookup/route";
import { GET as categories } from "../src/app/api/categories/route";
import { GET as quick } from "../src/app/api/quick/search/route";
import { GET as reports } from "../src/app/api/reports/dashboard/route";
import { GET as work } from "../src/app/api/operations/route";
import { GET as manufacturing } from "../src/app/api/manufacturing/route";
import { PATCH as reschedule } from "../src/app/api/orders/stage-tasks/[id]/route";
import { POST as startInspection } from "../src/app/api/qc/inspections/route";

/** SCALE_PRODUCTS=100000 turns this into a load test. Everything it creates is removed at the end. */
const COUNT = Number(process.env.SCALE_PRODUCTS || 230);
type Any = any;
async function run() {
  console.log(`\n  M25 — LONG LISTS AND LARGE ORDERS (${COUNT.toLocaleString("en-IN")} products)\n`);
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await client.query(sql, v)).rows[0].id as string;
  let tenant = "", other = "", manager = "", admin = "", worker = "", outsider = "", session = "", big = "", category = "";
  try {
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const company = (n: string) => one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M25 Tenant', $2, 'M25', 'active') RETURNING id`, [`M25${n}_${runId}`, `m25${n}-${runId}.test`]);
    tenant = await company("A"); other = await company("B");
    const user = async (t: string, name: string, role: string) => { const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, 'x', $2, 'active', false) RETURNING id`, [`m25_${name}_${runId}@test.internal`, `M25 ${name}`]); await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [t, id, role]); return id; };
    manager = await user(tenant, "manager", "QA_MANAGER"); admin = await user(tenant, "admin", "COMPANY_ADMIN"); worker = await user(tenant, "worker", "PRODUCTION_SUPERVISOR"); outsider = await user(other, "outsider", "QA_MANAGER");
    category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'CH', 'Chairs') RETURNING id`, [tenant]);
    await client.query(`INSERT INTO products (tenant_id, category_id, sku, name, material, status, created_at) SELECT $1, CASE WHEN n % 10 = 0 THEN $2::uuid END, 'SKU-' || lpad(n::text, 6, '0'), 'Product ' || n || CASE WHEN n % 97 = 0 THEN ' 50% teak' ELSE '' END, 'Oak', 'active', now() - n * interval '1 second' FROM generate_series(1, $3::int) n`, [tenant, category, COUNT]);
    await client.query(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date, created_at) SELECT $1, 'PO-' || n, CASE WHEN n % 3 = 0 THEN 'completed' ELSE 'in_production' END, CURRENT_DATE + 20, now() - n * interval '1 minute' FROM generate_series(1, $2::int) n`, [tenant, Math.ceil(COUNT / 10)]);
    await client.query("ANALYZE products, production_orders");
    await client.query(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) SELECT o.tenant_id, o.id, p.id, 40, 'in_production' FROM production_orders o JOIN products p ON p.tenant_id = o.tenant_id AND p.sku = 'SKU-' || lpad(substring(o.order_number FROM 4), 6, '0') WHERE o.tenant_id = $1`, [tenant]);
    big = (await client.query("SELECT id FROM products WHERE tenant_id = $1 AND sku = 'SKU-000007'", [tenant])).rows[0].id;
    await client.query("COMMIT;");
    if (COUNT > 10000) await client.query("ANALYZE production_order_items");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  session = (await createSession({ userId: manager, tenantId: tenant, roleId: "QA_MANAGER" })).sessionId;
  const sOut = (await createSession({ userId: outsider, tenantId: other, roleId: "QA_MANAGER" })).sessionId;
  const sAdmin = (await createSession({ userId: admin, tenantId: tenant, roleId: "COMPANY_ADMIN" })).sessionId;
  const rq = (path: string, method = "GET", body?: unknown, s = session) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const get = async (handler: (r: NextRequest) => Promise<Response>, path: string, s?: string) => { const r = await handler(rq(path, "GET", undefined, s)); assert.strictEqual(r.status, 200, path); return (await r.json()) as Any; };
  const timed = async (label: string, handler: (r: NextRequest) => Promise<Response>, path: string) => { const t: number[] = []; let size = 0; for (let i = 0; i < 3; i++) { const start = performance.now(); size = (await (await handler(rq(path))).text()).length; t.push(performance.now() - start); } console.log(`         ${label.padEnd(34)} ${Math.round(t.sort((a, b) => a - b)[1])} ms, ${(size / 1024).toFixed(0)} KB`); };
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const order = (number: string, item: Any) => rq("/api/orders", "POST", { orderNumber: number, targetDispatchDate: day(30), stageDates: { assembly_fit: day(5), polishing: day(10), packing: day(20), dispatch: day(30) }, stageAssignees: { assembly_fit: manager, polishing: manager, packing: manager, dispatch: manager }, items: [{ productId: big, routing: { sourcing: "in_house", entryStage: "raw_material" }, ...item }] }, sAdmin);

  try {
    await check("Products arrive one page at a time, without gaps or repeats, and know their total", async () => {
      const first = await get(products, "/api/products"); assert.strictEqual(first.products.length, 50); assert.strictEqual(first.total, COUNT); assert.strictEqual(first.hasMore, true);
      const seen = new Set<string>(); for (const offset of [0, 100, 200]) for (const p of (await get(products, `/api/products?limit=100&offset=${offset}`)).products) { assert.ok(!seen.has(p.id)); seen.add(p.id); } assert.strictEqual(seen.size, Math.min(300, COUNT));
      assert.strictEqual((await get(products, "/api/products?limit=99999")).products.length, 100, "a page is never larger than 100");
      assert.strictEqual((await get(products, "/api/products?limit=abc&offset=-5")).products.length, 50);
    });
    await check("Search covers every product, not just the page on screen, and treats % as a character", async () => {
      const last = await get(products, `/api/products?q=SKU-${String(COUNT).padStart(6, "0")}`); assert.strictEqual(last.total, 1);
      assert.strictEqual((await get(products, "/api/products?q=50%25 teak")).total, Math.floor(COUNT / 97)); assert.strictEqual((await get(products, "/api/products?q=%25%25")).total, 0);
      assert.strictEqual((await get(products, `/api/products?category=${category}`)).total, Math.floor(COUNT / 10)); assert.strictEqual((await get(products, "/api/products?category=NONE")).total, COUNT - Math.floor(COUNT / 10));
      assert.strictEqual((await get(products, `/api/products?id=${big}`)).products[0].sku, "SKU-000007"); assert.strictEqual((await get(products, "/api/products", sOut)).total, 0);
    });
    await check("Orders are paged, counted by status across the whole list, and searchable by product", async () => {
      const n = Math.ceil(COUNT / 10), all = await get(orders, "/api/orders?limit=5"); assert.strictEqual(all.orders.length, 5); assert.strictEqual(all.total, n); assert.strictEqual(all.counts.completed, Math.floor(n / 3));
      const { orders: found } = await get(orders, `/api/orders?q=${all.orders[0].items[0].sku}`); assert.ok(found.some((o: Any) => o.id === all.orders[0].id));
    });
    await check("Lots add up to the ordered quantity", async () => {
      const lots = planLots(600000, 5000, "B7"); assert.strictEqual(lots.length, 120); assert.strictEqual(lots[0].batchNumber, "B7-001");
      assert.deepStrictEqual(planLots(12, 5).map((l) => l.quantity), [5, 5, 2]); assert.deepStrictEqual(planLots(40, undefined, "X"), [{ quantity: 40, batchNumber: "X" }]);
    });
    let bigOrder = "";
    await check("A 6 lakh piece order becomes 120 lots, each with its own route, schedule and inline check", async () => {
      const start = performance.now(), res = await createOrder(order("BIG-1", { orderedQuantity: 600000, lotSize: 5000 })), body = await res.json();
      assert.strictEqual(res.status, 201, JSON.stringify(body)); console.log(`         created in ${Math.round(performance.now() - start)} ms`); bigOrder = body.order.id;
      const db = (await adminPool.query("SELECT count(*)::int n, sum(i.ordered_quantity)::int q, count(m.id)::int plans, sum((SELECT count(*) FROM production_stage_tasks s WHERE s.order_item_id = i.id))::int tasks FROM production_order_items i LEFT JOIN manufacturing_plans m ON m.order_item_id = i.id WHERE i.order_id = $1", [bigOrder])).rows[0];
      assert.deepStrictEqual(db, { n: 120, q: 600000, plans: 120, tasks: 480 });
      const listed = (await get(orders, "/api/orders?q=BIG-1")).orders[0]; assert.strictEqual(listed.items.length, 8); assert.strictEqual(listed.item_count, 120); assert.strictEqual(listed.total_quantity, 600000); assert.strictEqual(listed.items[0].batchNumber, "LOT-001");
      const full = (await get(orders, `/api/orders?id=${bigOrder}`)).orders[0]; assert.strictEqual(full.items.length, 120); assert.strictEqual(full.items[119].batchNumber, "LOT-120");
      const board = await get(lines, "/api/qc/lines?q=BIG-1"); assert.strictEqual(board.lines.length, 120); assert.ok(board.lines.every((l: Any) => l.process.inline.status === "not_started"));
      assert.strictEqual((await get(lines, "/api/qc/lines?q=LOT-057")).lines.length, 1);
    });
    await check("One lot's result does not touch the other lots", async () => {
      const [a, b] = (await get(lines, "/api/qc/lines?q=BIG-1")).lines;
      await adminPool.query(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, 'QC-LOT-1', $2, $3, $4, $5, 'inline', 'rejected', 5, 0, 0, 5)`, [tenant, bigOrder, a.id, big, worker]);
      const after = (await get(lines, "/api/qc/lines?q=BIG-1")).lines; assert.strictEqual(after.find((l: Any) => l.id === a.id).process.inline.status, "repeat"); assert.strictEqual(after.find((l: Any) => l.id === b.id).process.inline.status, "not_started");
    });
    await check("A date can be changed on one lot or on every lot at once, and never out of order", async () => {
      const task = async (lot: string, stage: string) => (await adminPool.query("SELECT s.id, s.planned_date::text d FROM production_stage_tasks s JOIN production_order_items i ON i.id = s.order_item_id WHERE i.order_id = $1 AND i.batch_number = $2 AND s.stage = $3", [bigOrder, lot, stage])).rows[0];
      const change = async (id: string, plannedDate: string, allLots?: boolean) => { const r = await reschedule(rq(`/api/orders/stage-tasks/${id}`, "PATCH", { plannedDate, assignedTo: manager, delayReason: "Glue late", allLots }, sAdmin), { params: Promise.resolve({ id }) }); return { status: r.status, body: (await r.json()) as Any }; };
      const first = await task("LOT-001", "assembly_fit");
      assert.strictEqual((await change(first.id, day(6))).body.otherLots, 0); assert.strictEqual((await task("LOT-002", "assembly_fit")).d, day(5));
      assert.strictEqual((await change(first.id, day(7), true)).body.otherLots, 119); assert.strictEqual((await task("LOT-120", "assembly_fit")).d, day(7));
      await change((await task("LOT-050", "polishing")).id, day(8));
      const refused = await change(first.id, day(9), true); assert.strictEqual(refused.status, 400); assert.match(refused.body.error, /1 other lot has dates/); assert.strictEqual((await task("LOT-001", "assembly_fit")).d, day(7), "nothing is half-changed");
    });
    await check("Too many lots, or too many pieces in one inspection, is refused in plain words", async () => {
      const many = await createOrder(order("BIG-2", { orderedQuantity: 600000, lotSize: 100 })); assert.strictEqual(many.status, 400); assert.match((await many.json()).error, /larger lot size/);
      const line = (await adminPool.query("INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 600000, 'in_production') RETURNING id", [tenant, bigOrder, big])).rows[0].id;
      await adminPool.query(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, 'QC-WHOLE-1', $2, $3, $4, $5, 'inline', 'approved', 5, 5, 0, 0)`, [tenant, bigOrder, line, big, worker]);
      const rule = (await adminPool.query("INSERT INTO qc_sampling_rules (tenant_id, name, stage, rule_type, percentage) VALUES ($1, 'Ten percent', 'midline', 'percentage', 10) RETURNING id", [tenant])).rows[0].id;
      const res = await startInspection(rq("/api/qc/inspections", "POST", { orderId: bigOrder, orderItemId: line, stage: "midline", samplingRuleId: rule, productionProgressPct: 100 })); assert.strictEqual(res.status, 400); assert.match((await res.json()).error, /60,000 pieces at once/);
    });
    await check("Excel import takes 5,000 products in one file, skips ones that exist, and refuses more", async () => {
      const send = async (count: number, commit: boolean) => { const book = new ExcelJS.Workbook(), sheet = book.addWorksheet("Products"); sheet.addRow(["SKU", "Name", "Category code", "Description", "Material", "Finish", "Length mm", "Width mm", "Height mm", "Weight kg", "Tolerance mm"]);
        sheet.addRow(["sku-000007", "Already here"]); for (let i = 1; i < count; i++) sheet.addRow([`imp-${i}`, `Imported ${i}`, i % 2 ? "NEWCAT" : "CH", "", "Teak", "", 100, 200, 300, 4.5, 0.5]);
        const form = new FormData(); form.set("file", new File([await book.xlsx.writeBuffer() as BlobPart], "p.xlsx")); if (commit) form.set("commit", "true");
        return importProducts(new NextRequest("http://localhost:3000/api/products/import", { method: "POST", headers: { Cookie: `${SESSION_COOKIE_NAME}=${sAdmin}` }, body: form })); };
      const start = performance.now(), res = await send(5000, true), body = await res.json(); assert.strictEqual(res.status, 200, JSON.stringify(body).slice(0, 300)); assert.strictEqual(body.imported, 4999); assert.strictEqual(body.counts.existing, 1);
      console.log(`         5,000 rows in ${Math.round(performance.now() - start)} ms`);
      const saved = (await get(products, "/api/products?q=IMP-4321")).products[0]; assert.deepStrictEqual([saved.length_mm, Number(saved.weight_kg), saved.category_name], [100, 4.5, "Newcat"]);
      assert.strictEqual((await send(5001, false)).status, 400);
    });
    console.log("\n  Time to answer (middle of 3):");
    for (const [label, handler, path] of [["Products, first page", products, "/api/products"], ["Products, deep page", products, `/api/products?offset=${COUNT - 50}`], ["Products, search", products, "/api/products?q=product 99"], ["Orders, first page", orders, "/api/orders"], ["Orders, search by product", orders, "/api/orders?q=product 99"], ["Report-a-problem product search", lookup, "/api/quality/lookup?q=product 99"],
      ["Quick search", quick, "/api/quick/search?q=product 99"], ["Inline/midline board", lines, "/api/qc/lines"], ["Manufacturing list", manufacturing, "/api/manufacturing"], ["Categories", categories, "/api/categories"], ["Reports", reports, "/api/reports/dashboard"], ["My work", work, "/api/operations?view=tasks"]] as [string, (r: NextRequest) => Promise<Response>, string][]) await timed(label, handler, path);
  } finally {
    // Only this run's two throwaway companies are touched.
    const c = await adminPool.connect();
    try {
      for (const table of ["production_stage_tasks", "manufacturing_plans", "qc_inspections", "qc_sampling_rules", "production_order_items", "production_orders", "products"]) {
        await c.query("BEGIN"); await c.query("SELECT set_config('app.is_super_admin', 'true', true)");
        await c.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [[tenant, other]]); await c.query("COMMIT");
        // Deleting a product checks every table that can point at it, so clear the emptied rows out first.
        if (COUNT > 10000) await c.query(`VACUUM ANALYZE ${table}`);
      }
    } catch (e) { await c.query("ROLLBACK"); console.log(`  Cleanup left test rows behind: ${e instanceof Error ? e.message : e}`); } finally { c.release(); }
  }
  console.log(`\n  M25 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
