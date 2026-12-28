import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { adminPool } from "../src/db";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { inspectionReportPdf } from "../src/lib/qc/inspection-report-pdf";
import type { InspectionReport } from "../src/lib/qc/inspection-report";
import { GET as report } from "../src/app/api/qc/inspections/[id]/report/route";
import { GET as photoGet, PUT as photoPut } from "../src/app/api/products/[id]/photo/route";
import { POST as drawingPost } from "../src/app/api/products/[id]/drawings/route";
import { POST as evidencePost } from "../src/app/api/qc/evidence/upload/route";
import { GET as search } from "../src/app/api/quick/search/route";
import { GET as quick } from "../src/app/api/quick/[type]/[id]/route";

type Any = any;
const at = (id: string) => ({ params: Promise.resolve({ id }) });

async function run() {
  console.log("\n  M22 — INSPECTION REPORTS, PRODUCT PICTURES & QUICK OPEN\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await client.query(sql, v)).rows[0].id as string;
  let tenant = "", other = "", manager = "", inspector = "", inspector2 = "", outsider = "", reporter = "", table = "", chair = "", order = "", inline = "", draft = "";
  try {
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const company = (c: string) => one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M22', 'active') RETURNING id`, [`${c}_${runId}`, `${c} Tenant`, `${c.toLowerCase()}-${runId}.test`]);
    tenant = await company("M22"); other = await company("M22B");
    const user = async (t: string, name: string, role: string) => { const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, 'x', $2, 'active', false) RETURNING id`, [`m22_${name}_${runId}@test.internal`, `M22 ${name}`]); await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [t, id, role]); return id; };
    manager = await user(tenant, "manager", "QA_MANAGER"); inspector = await user(tenant, "inspector", "QA_INSPECTOR"); inspector2 = await user(tenant, "inspector2", "QA_INSPECTOR"); reporter = await user(tenant, "reporter", "EMPLOYEE_REPORTER"); outsider = await user(other, "outsider", "QA_MANAGER");
    const category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'C', 'Furniture') RETURNING id`, [tenant]);
    const product = (sku: string, name: string) => one(`INSERT INTO products (tenant_id, category_id, sku, name, status, length_mm, width_mm, height_mm, tolerance_mm) VALUES ($1, $2, $3, $4, 'active', 1200, 600, 750, 2) RETURNING id`, [tenant, category, sku, name]);
    table = await product(`TBL-${runId}`, "Oak table"); chair = await product(`CHR-${runId}`, "Side chair");
    order = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'in_production', CURRENT_DATE + 14) RETURNING id`, [tenant, `PO-${runId}`]);
    const line = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 40, 'in_production') RETURNING id`, [tenant, order, table]);
    const inspection = (n: string, status: string, q: number[]) => one(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, $2, $3, $4, $5, $6, 'inline', $7, $8, $9, $10, $11) RETURNING id`, [tenant, n, order, line, table, inspector, status, ...q]);
    inline = await inspection(`QC-${runId}-1`, "in_progress", [5, 4, 1, 0]); draft = await inspection(`QC-${runId}-2`, "in_progress", [5, 0, 0, 0]);
    for (let p = 1; p <= 5; p++) { await client.query(`INSERT INTO qc_inspection_items (tenant_id, inspection_id, piece_number, item_name, item_type, result, measured_value, nominal_value, tolerance_mm, unit, remarks, verified_at) VALUES ($1, $2, $3, 'Length', 'measurement', $4, $5, 1200, 2, 'mm', $6, now())`, [tenant, inline, p, p === 3 ? "fail" : "pass", p === 3 ? 1206 : 1200.5, p === 3 ? "Too long" : null]);
      await client.query(`INSERT INTO qc_inspection_items (tenant_id, inspection_id, piece_number, item_name, item_type, result, verified_at) VALUES ($1, $2, $3, 'Joints', 'checklist', 'pass', now())`, [tenant, inline, p]); }
    await client.query(`INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended, cad_x, cad_y) VALUES ($1, $2, 3, 'DIM', 'Dimensions', 'major', 'मेज़ 6 mm लंबी है', 'rework', 40, 40)`, [tenant, inline]);
    await client.query("COMMIT;");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  const session = async (userId: string, tenantId: string, roleId: string) => (await createSession({ userId, tenantId, roleId })).sessionId;
  const sManager = await session(manager, tenant, "QA_MANAGER"), sInspector = await session(inspector, tenant, "QA_INSPECTOR"), sInspector2 = await session(inspector2, tenant, "QA_INSPECTOR"), sReporter = await session(reporter, tenant, "EMPLOYEE_REPORTER"), sOut = await session(outsider, other, "QA_MANAGER");
  const rq = (path: string, s: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s}`, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const picture = async (color: string) => (await sharp({ create: { width: 900, height: 700, channels: 3, background: color } }).jpeg().toBuffer()).toString("base64");
  const getReport = (id: string, s: string, q = "") => report(rq(`/api/qc/inspections/${id}/report${q}`, s), at(id));
  const thumb = (id: string, s: string, extra = {}) => photoGet(rq(`/api/products/${id}/photo`, s, "GET", undefined, extra), at(id));
  const colour = async (r: Response) => { const { data } = await sharp(Buffer.from(await r.arrayBuffer())).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return [...data]; };

  let evidenceId = "";
  await check("A product without a photo shows its drawing, and without either says so", async () => {
    assert.strictEqual((await thumb(table, sManager)).status, 404);
    const dxf = ["0", "SECTION", "2", "ENTITIES", "0", "LINE", "8", "A", "10", "0", "20", "0", "11", "100", "21", "50", "0", "ENDSEC", "0", "EOF"].join("\n");
    assert.strictEqual((await drawingPost(rq(`/api/products/${table}/drawings`, sManager, "POST", { drawingNumber: "D-1", title: "Table", version: "v1.0", fileName: "t.dxf", fileBase64: Buffer.from(dxf).toString("base64") }), at(table))).status, 201);
    const r = await thumb(table, sManager); assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get("x-picture-source"), "drawing");
    await adminPool.query("UPDATE qc_inspections SET drawing_id=(SELECT id FROM product_drawings WHERE product_id=$1) WHERE id=$2", [table, inline]);
  });
  await check("A manager can set the picture; others cannot; products never share one", async () => {
    const put = (id: string, s: string, body: unknown) => photoPut(rq(`/api/products/${id}/photo`, s, "PUT", body), at(id)), red = { photo: `data:image/jpeg;base64,${await picture("#c02020")}` };
    assert.strictEqual((await put(table, sInspector, red)).status, 403); assert.strictEqual((await put(table, sOut, red)).status, 404); assert.strictEqual((await put(table, sManager, { photo: "data:image/png;base64,bm90IGFuIGltYWdlIGF0IGFsbA==" })).status, 400);
    assert.strictEqual((await put(table, sManager, red)).status, 200);
    const r = await thumb(table, sInspector), etag = r.headers.get("etag")!; assert.strictEqual(r.headers.get("x-picture-source"), "photo"); const [red8, green8] = await colour(r); assert.ok(red8 > 150 && green8 < 80);
    assert.strictEqual((await thumb(table, sInspector, { "if-none-match": etag })).status, 304);
    assert.strictEqual((await thumb(chair, sManager)).status, 404); assert.strictEqual((await thumb(table, sOut)).status, 404); assert.strictEqual((await thumb(table, sReporter)).status, 403);
  });
  await check("An inspection photo can become the product picture, only for its own product", async () => {
    const upload = await evidencePost(rq("/api/qc/evidence/upload", sInspector, "POST", { inspectionId: inline, pieceNumber: 1, evidenceType: "inspection_photo", originalImageBase64: `data:image/jpeg;base64,${await picture("#2020c0")}` }));
    const body = await upload.json(); assert.strictEqual(upload.status, 201, JSON.stringify(body)); evidenceId = body.evidence.id;
    assert.strictEqual((await photoPut(rq(`/api/products/${chair}/photo`, sManager, "PUT", { evidenceId }), at(chair))).status, 404);
    assert.strictEqual((await photoPut(rq(`/api/products/${table}/photo`, sManager, "PUT", { evidenceId }), at(table))).status, 200);
    const [r, , b] = await colour(await thumb(table, sManager)); assert.ok(b > 150 && r < 80);
  });
  await check("The report opens only after the inspection is submitted", async () => {
    const early = await getReport(draft, sManager); assert.strictEqual(early.status, 409); assert.match((await early.json()).error, /submitted/);
    await adminPool.query("UPDATE qc_inspections SET status='submitted',submitted_at=now() WHERE id=$1", [inline]);
    const { report: r } = await (await getReport(inline, sInspector)).json() as { report: InspectionReport };
    assert.deepStrictEqual(r.totals, { inspected: 5, accepted: 4, rework: 1, rejected: 0 }); assert.deepStrictEqual(r.outcomes, ["accepted", "accepted", "rework", "accepted", "accepted"]);
    assert.strictEqual(r.verdict.label, "Waiting for decision"); assert.strictEqual(r.decided, false);
    const length = r.checks.find((c) => c.name === "Length")!; assert.strictEqual(length.target, "1200 mm ±2"); assert.deepStrictEqual(length.cells[2], { piece: 3, result: "fail", text: "1206" }); assert.deepStrictEqual(length.notes, ["Piece 3: Too long"]);
    assert.strictEqual(r.defects[0].x, 40); assert.strictEqual(r.photos.length, 1);
  });
  await check("The PDF is a real document with pictures, including Hindi text", async () => {
    const r = await getReport(inline, sManager, "?format=pdf&download=1"); assert.strictEqual(r.status, 200); assert.strictEqual(r.headers.get("content-type"), "application/pdf"); assert.match(r.headers.get("content-disposition")!, /attachment.*TBL-/);
    const doc = await PDFDocument.load(await r.arrayBuffer()); assert.ok(doc.getPageCount() >= 1); assert.match(doc.getTitle()!, /Inline QC report/);
    const images = doc.context.enumerateIndirectObjects().filter(([, o]) => String((o as Any).dict ?? "").includes("/Subtype /Image")); assert.ok(images.length >= 4, `product, drawing, photo and Hindi line expected, got ${images.length}`);
  });
  await check("Large inspections still give a readable PDF", async () => {
    const { report: base } = await (await getReport(inline, sManager)).json() as { report: InspectionReport };
    const cells = Array.from({ length: 300 }, (_, n) => ({ piece: n + 1, result: n % 9 ? "pass" as const : "fail" as const, text: n % 9 ? "Pass" : "Fail" }));
    const big: InspectionReport = { ...base, totals: { inspected: 300, accepted: 266, rework: 34, rejected: 0 }, outcomes: cells.map((c) => c.result === "pass" ? "accepted" : "rework"),
      checks: Array.from({ length: 14 }, (_, n) => ({ name: `Check ${n} ${"with a long name ".repeat(6)}`, target: null, cells, failed: 34, notes: ["x".repeat(400)] })), defects: Array.from({ length: 60 }, (_, n) => ({ ...base.defects[0], no: n + 1, description: "Long description ".repeat(30) })) };
    const bytes = await inspectionReportPdf(big, { product: null, drawing: null, photos: new Map() }); assert.ok((await PDFDocument.load(bytes)).getPageCount() > 5);
  });
  await check("Reports follow the same access rules as inspections", async () => {
    assert.strictEqual((await getReport(inline, sInspector2)).status, 404, "another inspector's work"); assert.strictEqual((await getReport(inline, sOut, "?format=pdf")).status, 404); assert.strictEqual((await getReport(inline, sReporter)).status, 403);
  });
  await check("Open anything finds records, and only those the person may see", async () => {
    const find = async (q: string, s: string) => (await (await search(rq(`/api/quick/search?${new URLSearchParams({ q })}`, s))).json()).results as Any[];
    assert.deepStrictEqual([...new Set((await find(runId, sManager)).map((r) => r.type))].sort(), ["inspection", "order", "product"]);
    assert.ok(!(await find(runId, sInspector2)).some((r) => r.type === "inspection")); assert.deepStrictEqual(await find(runId, sReporter), []); assert.deepStrictEqual(await find(runId, sOut), []); assert.deepStrictEqual(await find("%%", sManager), []);
  });
  await check("The pop-up card describes each kind of record", async () => {
    const card = async (type: string, id: string, s = sManager) => { const r = await quick(rq(`/api/quick/${type}/${id}`, s), { params: Promise.resolve({ type, id }) }); return { status: r.status, card: (await r.json()).card as Any }; };
    const p = await card("product", table); assert.strictEqual(p.card.title, "Oak table"); assert.strictEqual(p.card.list.rows.length, 2);
    const o = await card("order", order); assert.strictEqual(o.card.list.rows[0].productId, table); assert.match(o.card.list.rows[0].status, /Inline QC next/);
    const i = await card("inspection", inline); assert.ok(i.card.actions.some((a: Any) => a.label === "PDF")); assert.ok(!(await card("inspection", draft)).card.actions.some((a: Any) => a.label === "Report"));
    assert.strictEqual((await card("inspection", inline, sInspector2)).status, 404); assert.strictEqual((await card("order", order, sOut)).status, 404); assert.strictEqual((await card("product", table, sReporter)).status, 403); assert.strictEqual((await card("user", manager)).status, 400);
  });
  console.log(`\n  M22: ${passed} passed, ${failed} failed\n`); await adminPool.end().catch(() => {}); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
