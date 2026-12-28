import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { ROLE_DEFINITIONS } from "../src/lib/auth/roles";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { canOpenWorkspace } from "../src/lib/auth/workspace-access";
import { saveLogo } from "../src/lib/company/logo";
import { processAndSaveEvidence } from "../src/lib/evidence";
import { noticeHref } from "../src/lib/notify";
import { scanQualityAlerts } from "../src/lib/quality/alerts";
import { scopeReady } from "../src/lib/scope/ready";
import { getTenantFile } from "../src/lib/storage";
import { GET as companies, POST as addCompany } from "../src/app/api/companies/route";
import { PATCH as editCompany } from "../src/app/api/companies/[id]/route";
import { GET as orders } from "../src/app/api/orders/route";
import { GET as order, PATCH as editOrder } from "../src/app/api/orders/[id]/route";
import { GET as product, PATCH as editProduct } from "../src/app/api/products/[id]/route";
import { POST as ask } from "../src/app/api/qc/ask/route";
import { GET as photo } from "../src/app/api/qc/evidence/[id]/view/route";
import { POST as upload } from "../src/app/api/qc/evidence/upload/route";
import { POST as start } from "../src/app/api/qc/inspections/route";
import { GET as inspection, PATCH as saveInspection } from "../src/app/api/qc/inspections/[id]/route";
import { POST as assign } from "../src/app/api/qc/inspections/[id]/assign/route";
import { DELETE as unmark, GET as marks, POST as mark } from "../src/app/api/qc/inspections/[id]/marks/route";
import { GET as inspectors } from "../src/app/api/qc/inspectors/route";
import { POST as reject } from "../src/app/api/qc/rejections/route";
import { GET as repairs } from "../src/app/api/qc/rework/route";
import { GET as repair, PATCH as updateRepair } from "../src/app/api/qc/rework/[id]/route";
import { GET as dashboard } from "../src/app/api/reports/dashboard/route";
import { POST as exportReport } from "../src/app/api/reports/export/route";
import { GET as choices } from "../src/app/api/reports/filters/route";
import { GET as reportList } from "../src/app/api/reports/inspections/route";
import { GET as roles } from "../src/app/api/roles/route";
import { POST as addUser } from "../src/app/api/users/route";

type Any = any;
type Handler = (req: NextRequest, ctx: Any) => Promise<Response>;
async function run() {
  console.log("\n  M30 — THE LAST GAPS AGAINST THE REQUIREMENTS\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), PW = "teak chair morning 28", ids: Record<string, string> = {}, tokens: Record<string, string> = {}, c = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await c.query(sql, v)).rows[0].id as string;
  const people = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", second: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR", worker: "PRODUCTION_SUPERVISOR", reporter: "EMPLOYEE_REPORTER" };
  let tenant = "", po = "", po2 = "", line = "", line2 = "", prod = "", drawing = "", customer = "", category = "", old = "", rework = "", otherRework = "";
  const ready = await scopeReady(adminPool);
  try {
    const hash = await hashPassword(PW); await c.query("BEGIN;"); await c.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M30 Tenant', $2, 'M30', 'active') RETURNING id`, [`M30_${runId}`, `m30-${runId}.test`]);
    for (const [n, r] of Object.entries(people)) { ids[n] = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m30_${n}_${runId}@test.internal`, hash, `M30 ${n}`]); await c.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[n], n === "worker" && ready ? "PRODUCTION_STAFF" : r]); }
    ids.platform = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, 'M30 platform', 'active', false) RETURNING id`, [`m30_platform_${runId}@test.internal`, hash]); await c.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, 'PLATFORM_SUPER_ADMIN', 'active')`, [tenant, ids.platform]);
    category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'CH', 'Chairs') RETURNING id`, [tenant]); customer = await one(`INSERT INTO customers (tenant_id, code, name, status) VALUES ($1, 'C1', 'Oak Export', 'active') RETURNING id`, [tenant]);
    prod = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, 'CH-30', 'Oak chair', 'active') RETURNING id`, [tenant, category]); const plain = await one(`INSERT INTO products (tenant_id, sku, name, status) VALUES ($1, 'TB-30', 'Side table', 'active') RETURNING id`, [tenant]);
    drawing = await one(`INSERT INTO product_drawings (tenant_id, product_id, drawing_number, title, version, file_url, file_name, file_size_bytes, mime_type, sha256_checksum, is_current) VALUES ($1, $2, 'D-30', 'Chair', 'v1', '/x', 'x.png', 10, 'image/png', repeat('a',64), true) RETURNING id`, [tenant, prod]);
    const newOrder = (n: string, cust: string | null) => one(`INSERT INTO production_orders (tenant_id, customer_id, order_number, status, target_dispatch_date) VALUES ($1, $2, $3, 'in_production', CURRENT_DATE + 9) RETURNING id`, [tenant, cust, n]); po = await newOrder("PO-30", customer); po2 = await newOrder("PO-31", null);
    const newLine = (o: string, p: string) => one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status) VALUES ($1, $2, $3, 100, 'LOT-1', 'pending_inline_qc') RETURNING id`, [tenant, o, p]); line = await newLine(po, prod); line2 = await newLine(po2, plain);
    const done = (n: string, o: string, l: string, p: string, who: string, hours: number) => one(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, created_at, submitted_at) VALUES ($1, $2, $3, $4, $5, $6, 'component', 'rework_required', 10, 8, 2, 0, now()-interval '5 hours', now()-interval '5 hours'+$7*interval '1 hour') RETURNING id`, [tenant, n, o, l, p, who, hours]);
    old = await done("QC-30-1", po, line, prod, ids.inspector, 2); const other = await done("QC-30-2", po2, line2, plain, ids.second, 4);
    const defect = (i: string, cat: string) => one(`INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended) VALUES ($1, $2, 1, 'STD-FINISH', $3, 'minor', 'Scratch on seat', 'rework') RETURNING id`, [tenant, i, cat]); await defect(old, "Finish"); await defect(other, "Joint");
    const fix = (n: string, i: string, o: string, l: string, p: string, who: string) => one(`INSERT INTO rework_orders (tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id, piece_number, defect_category, defect_description, affected_quantity, severity, assigned_to_user_id, rework_status, target_completion_date) VALUES ($1, $2, $3, $4, $5, $6, 1, 'Finish', 'Scratch on seat', 1, 'minor', $7, 'assigned', CURRENT_DATE - 2) RETURNING id`, [tenant, n, i, o, l, p, who]);
    rework = await fix("RW-30-1", old, po, line, prod, ids.worker); otherRework = await fix("RW-30-2", other, po2, line2, plain, ids.supervisor); await c.query("COMMIT;");
  } catch (e) { await c.query("ROLLBACK;"); throw e; } finally { c.release(); }
  for (const [n, r] of [...Object.entries(people), ["platform", "PLATFORM_SUPER_ADMIN"]]) tokens[n] = (await createSession({ userId: ids[n], tenantId: tenant, roleId: r })).sessionId;
  const raw = (h: Handler, who: string, method: string, body?: unknown, id = "", query = "") => h(new NextRequest(`http://localhost:3000/x${query}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${tokens[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
  const call = async (...a: Parameters<typeof raw>) => { const r = await raw(...a); return { status: r.status, body: (await r.json()) as Any }; };
  const ok = async (...a: Parameters<typeof raw>) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.body).slice(0, 240)}`); return r.body; };
  const row = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows[0];
  const notices = async (who: string) => (await adminPool.query("SELECT message,dedupe_key FROM quality_notifications WHERE tenant_id=$1 AND user_id=$2 ORDER BY created_at", [tenant, ids[who]])).rows as { message: string; dedupe_key: string }[];
  const image = (await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#8aa" } }).jpeg().toBuffer()).toString("base64");
  let assigned = "";

  await check("A manager assigns an inspection; the inspector is told and does it", async () => {
    const list = await ok(inspectors, "manager", "GET"); assert.deepStrictEqual(list.inspectors.map((p: Any) => p.full_name), ["M30 inspector", "M30 manager", "M30 second"]); assert.strictEqual((await call(inspectors, "inspector", "GET")).status, 403);
    const body = { stage: "inline", orderId: po, orderItemId: line, inspectorId: ids.inspector }; assert.strictEqual((await call(start, "second", "POST", body)).status, 403); assert.strictEqual((await call(start, "manager", "POST", { ...body, inspectorId: ids.supervisor })).status, 400);
    assigned = (await ok(start, "manager", "POST", body)).inspection.id; assert.deepStrictEqual(await row("SELECT status,inspector_id FROM qc_inspections WHERE id=$1", [assigned]), { status: "assigned", inspector_id: ids.inspector });
    const n = (await notices("inspector")).at(-1)!; assert.match(n.message, /is assigned to you: Oak chair, PO-30/); assert.strictEqual(noticeHref(n.dedupe_key, null), `/qc/inspection/${assigned}`); assert.strictEqual((await call(inspection, "second", "GET", undefined, assigned)).status, 404); await ok(inspection, "inspector", "GET", undefined, assigned);
  });
  await check("It can be given to somebody else until it is submitted", async () => {
    assert.strictEqual((await call(assign, "inspector", "POST", { inspectorId: ids.second }, assigned)).status, 403); await ok(assign, "manager", "POST", { inspectorId: ids.second }, assigned); assert.strictEqual((await call(assign, "manager", "POST", { inspectorId: ids.second }, assigned)).status, 409); assert.strictEqual((await call(assign, "manager", "POST", { inspectorId: ids.reporter }, assigned)).status, 400);
    assert.strictEqual((await call(saveInspection, "inspector", "PATCH", { submit: false }, assigned)).status, 403); await ok(saveInspection, "second", "PATCH", { submit: false, notes: "Started" }, assigned); assert.strictEqual((await row("SELECT status FROM qc_inspections WHERE id=$1", [assigned])).status, "in_progress"); assert.match((await notices("inspector")).at(-1)!.message, /was given to M30 second/); assert.strictEqual((await call(assign, "manager", "POST", { inspectorId: ids.inspector }, old)).status, 409);
  });
  await check("Production asks for an inspector once a day, and only when the line is ready", async () => {
    await ok(ask, "supervisor", "POST", { orderItemId: line2, stage: "inline" }); await ok(ask, "supervisor", "POST", { orderItemId: line2, stage: "inline" }); assert.strictEqual((await notices("manager")).filter((n) => /ready for Inline QC/.test(n.message)).length, 1);
    assert.strictEqual((await call(ask, "supervisor", "POST", { orderItemId: line2, stage: "final" })).status, 409); assert.strictEqual((await call(ask, "reporter", "POST", { orderItemId: line2, stage: "inline" })).status, 403);
  });
  await check("Managers hear about rejections, and overdue repairs reach whoever must act", async () => {
    const r = await ok(reject, "inspector", "POST", { inspectionId: old, orderId: po, orderItemId: line, productId: prod, quantity: 1, pieceNumber: 2, reason: "Split seat", severity: "critical" }); assert.ok(r.rejection.id); const n = (await notices("manager")).find((x) => /1 piece rejected. Split seat/.test(x.message))!; assert.ok(n); assert.strictEqual(noticeHref(n.dedupe_key, null), "/workspace/rework?tab=rejections");
    const scan = () => withTenantContext({ tenantId: tenant, isSuperAdmin: true }, (x) => scanQualityAlerts(x, tenant)); await scan(); await scan(); const late = async (who: string) => (await notices(who)).filter((x) => /^Overdue repair/.test(x.message)).map((x) => x.message.slice(15, 22)); assert.deepStrictEqual(await late("worker"), ["RW-30-1"]); assert.deepStrictEqual((await late("manager")).sort(), ["RW-30-1", "RW-30-2"]); assert.deepStrictEqual(await late("inspector"), []);
  });
  await check("The photo stamp names the stage, inspector and photo, with the company logo", async () => {
    const base = { tenantId: tenant, inspectionId: old, orderId: po, orderItemId: line, evidenceType: "inspection_photo", originalImageBase64: image, createdBy: ids.inspector, companyName: "M30 Tenant", companyWatermark: "M30", orderNumber: "PO-30", sku: "CH-30", inspectionNumber: "QC-30-1", inspectorName: "M30 inspector", stage: "midline" } as Any;
    const logo = await sharp({ create: { width: 300, height: 120, channels: 3, background: "#ff0000" } }).png().toBuffer(), stored = await processAndSaveEvidence({ ...base, companyLogo: logo }); for (const t of [/STAGE: Midline QC/, /INSPECTOR: M30 inspector/, new RegExp(`EVIDENCE ID: ${stored.id}`)]) assert.match(stored.watermarkTextBurned, t);
    const read = async (s: Any) => sharp((await getTenantFile({ tenantId: tenant, subfolder: `evidence/${old}`, fileName: String(s.watermarkedFilePath).split("/").pop()! }))!.buffer); const { data, info } = await (await read(stored)).raw().toBuffer({ resolveWithObject: true }); assert.strictEqual(info.width, 1200);
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]; const [r, g] = at(1080, 834); assert.ok(r > 200 && g < 60, `logo ${r},${g}`); assert.ok(at(600, 200)[0] > 100, "the picture itself is untouched"); assert.ok(at(3, 790)[0] < 60, "dark strip");
    await processAndSaveEvidence({ ...base, companyLogo: Buffer.from("not a picture") }); const turned = (await sharp(Buffer.from(image, "base64")).withMetadata({ orientation: 6 }).jpeg().toBuffer()).toString("base64"), up = await (await read(await processAndSaveEvidence({ ...base, originalImageBase64: turned, companyLogo: logo }))).metadata(); assert.deepStrictEqual([up.width, up.height], [900, 1200]);
  });
  await check("Photos are refused when the company's storage is full", async () => {
    await saveLogo(tenant, await sharp({ create: { width: 200, height: 80, channels: 3, background: "#222" } }).png().toBuffer()).catch(() => ""); const body = { inspectionId: assigned, pieceNumber: 1, evidenceType: "inspection_photo", originalImageBase64: `data:image/jpeg;base64,${image}` };
    await adminPool.query("UPDATE companies SET storage_allocation_mb=1 WHERE id=$1", [tenant]); await ok(upload, "second", "POST", body);
    // Saved photos can never be changed, so a big one is added instead.
    await adminPool.query(`INSERT INTO qc_evidence SELECT (jsonb_populate_record(NULL::qc_evidence, to_jsonb(e)||jsonb_build_object('id',gen_random_uuid(),'file_size_bytes',1048000))).* FROM qc_evidence e WHERE e.tenant_id=$1 LIMIT 1`, [tenant]);
    const no = await call(upload, "second", "POST", body); assert.strictEqual(no.status, 507); assert.match(no.body.error, /storage is full/); await adminPool.query("UPDATE companies SET storage_allocation_mb=5120 WHERE id=$1", [tenant]); await ok(upload, "second", "POST", body);
  });
  await check("Reports filter by customer, category, inspector and defect, on screen and in exports", async () => {
    const pick = await ok(choices, "manager", "GET"); assert.deepStrictEqual([pick.customers.length, pick.categories.length, pick.defects.map((d: Any) => d.id)], [1, 1, ["Finish", "Joint"]]); assert.ok(pick.inspectors.length >= 2); assert.strictEqual((await call(choices, "inspector", "GET")).status, 403);
    for (const [q, want] of [["", 2], [`?customerId=${customer}`, 1], [`?categoryId=${category}`, 1], [`?inspectorId=${ids.second}`, 1], ["?defectCategory=Joint", 1], [`?customerId=${customer}&defectCategory=Joint`, 0], ["?customerId=nonsense", 2]] as const) assert.strictEqual((await ok(dashboard, "manager", "GET", undefined, "", q)).kpis.inspections.total_inspections, want, q);
    assert.deepStrictEqual((await ok(reportList, "manager", "GET", undefined, "", `?status=rework_required&customerId=${customer}`)).inspections.map((i: Any) => i.inspection_number), ["QC-30-1"]);
    for (const [type, want] of [["inspections", 1], ["defects", 1], ["kpi_summary", 1]] as const) assert.strictEqual((await ok(exportReport, "manager", "POST", { format: "csv", reportType: type, defectCategory: "Finish", customerId: customer })).rowCount, want, type);
  });
  await check("Average inspection and repair times are shown, or 'no data'", async () => {
    const t = (await ok(dashboard, "manager", "GET")).kpis.times; assert.strictEqual(Math.round(t.inspectionHours * 10) / 10, 3); assert.strictEqual(t.repairHours, null); await adminPool.query("UPDATE rework_orders SET created_at=now()-interval '10 hours',completed_at=now()-interval '4 hours' WHERE id=$1", [otherRework]); assert.strictEqual(Math.round((await ok(dashboard, "manager", "GET")).kpis.times.repairHours), 6); await adminPool.query("UPDATE rework_orders SET completed_at=NULL WHERE id=$1", [otherRework]);
  });
  await check("Only the platform administrator adds companies and switches them off", async () => {
    const code = `NEW${runId}`, body = { code, name: "New Factory", storageMb: 200, adminName: "First Admin", adminEmail: `first_${runId}@test.internal`, adminPassword: "walnut shelf evening 5" }; for (const who of ["admin", "manager"]) { assert.strictEqual((await call(companies, who, "GET")).status, 403); assert.strictEqual((await call(addCompany, who, "POST", body)).status, 403); }
    assert.strictEqual((await call(addCompany, "platform", "POST", { ...body, adminPassword: "Password123!" })).status, 400); const id = (await ok(addCompany, "platform", "POST", body)).id; assert.strictEqual((await call(addCompany, "platform", "POST", { ...body, adminEmail: `z_${runId}@test.internal` })).status, 409); assert.strictEqual((await call(addCompany, "platform", "POST", { ...body, code: `X${runId}` })).status, 409);
    const first = (await row("SELECT user_id FROM tenant_memberships WHERE tenant_id=$1", [id])).user_id; tokens.first = (await createSession({ userId: first, tenantId: id, roleId: "COMPANY_ADMIN" })).sessionId; assert.strictEqual((await ok(orders, "first", "GET")).orders.length, 0); assert.strictEqual((await call(order, "first", "GET", undefined, po)).status, 404);
    await ok(editCompany, "platform", "PATCH", { name: "New Factory Ltd", storageMb: 300, active: false }, id); assert.strictEqual((await call(orders, "first", "GET")).status, 401 === (await call(orders, "first", "GET")).status ? 401 : 403); assert.strictEqual((await call(editCompany, "platform", "PATCH", { name: "Mine", storageMb: 300, active: false }, tenant)).status, 409); assert.strictEqual((await ok(companies, "platform", "GET", undefined, "", `?q=${code}`)).companies[0].status, "suspended"); assert.deepStrictEqual([canOpenWorkspace("/companies", "COMPANY_ADMIN"), canOpenWorkspace("/companies", "PLATFORM_SUPER_ADMIN")], [false, true]);
  });
  const staff = async (who: string) => (await ok(roles, who, "GET")).roles.find((r: Any) => r.id === "PRODUCTION_STAFF").isAssignable;
  if (!ready) {
    await check("Before the database update the new details say so, and nothing else breaks", async () => {
      assert.strictEqual(await staff("admin"), false); assert.strictEqual((await call(addUser, "admin", "POST", { email: `w_${runId}@test.internal`, fullName: "Worker Two", roleId: "PRODUCTION_STAFF", initialPassword: PW })).status, 409); const no = await call(editOrder, "admin", "PATCH", { salesOrderNumber: "SO-1" }, po); assert.strictEqual(no.status, 409); assert.match(no.body.error, /one database update/); await ok(editOrder, "admin", "PATCH", { salesOrderNumber: null, productionStartDate: null, priority: "rush" }, po);
      assert.strictEqual((await call(editProduct, "manager", "PATCH", { constructionSpecs: "Mortise" }, prod)).status, 409); await ok(editProduct, "manager", "PATCH", { constructionSpecs: null, name: "Oak chair" }, prod); assert.deepStrictEqual(await ok(marks, "second", "GET", undefined, assigned), { ready: false, marks: [] });
    });
    console.log("  [SKIP] 3 checks need the database update: npm run db:migrate:scope");
  } else {
    await check("Orders keep a sales order number and start date; products keep construction details", async () => {
      assert.strictEqual((await call(editOrder, "admin", "PATCH", { productionStartDate: "2099-01-01" }, po)).status, 409); await ok(editOrder, "admin", "PATCH", { salesOrderNumber: "SO-1025", productionStartDate: "2026-01-05" }, po); const o = (await ok(order, "manager", "GET", undefined, po)).order; assert.deepStrictEqual([o.sales_order_number, o.production_start_date], ["SO-1025", "2026-01-05"]); await ok(editOrder, "admin", "PATCH", { priority: "rush" }, po); assert.strictEqual((await ok(order, "manager", "GET", undefined, po)).order.sales_order_number, "SO-1025");
      assert.deepStrictEqual((await ok(orders, "manager", "GET", undefined, "", "?q=SO-1025")).orders.map((x: Any) => x.order_number), ["PO-30"]); await ok(editProduct, "manager", "PATCH", { constructionSpecs: "Mortise and tenon, 8 mm dowels" }, prod); assert.match((await ok(product, "manager", "GET", undefined, prod)).product.construction_specs, /dowels/); assert.match((await ok(inspection, "second", "GET", undefined, assigned)).inspection.construction_specs, /dowels/);
    });
    await check("Good areas are marked on the drawing, only while the inspection is open", async () => {
      const m = { pieceNumber: 1, area: "joint", x: 40.5, y: 60 }, id = (await ok(mark, "second", "POST", m, assigned)).id; assert.strictEqual((await call(mark, "inspector", "POST", m, assigned)).status, 403); assert.strictEqual((await call(mark, "second", "POST", { ...m, pieceNumber: 99 }, assigned)).status, 400); assert.strictEqual((await call(mark, "second", "POST", { ...m, area: "roof" }, assigned)).status, 400); assert.strictEqual((await call(mark, "manager", "POST", m, old)).status, 409);
      assert.deepStrictEqual((await ok(marks, "manager", "GET", undefined, assigned)).marks.map((x: Any) => [x.area, x.x, x.y]), [["joint", 40.5, 60]]); await ok(unmark, "second", "DELETE", undefined, assigned, `?mark=${id}`); assert.strictEqual((await ok(marks, "second", "GET", undefined, assigned)).marks.length, 0); assert.ok((await row("SELECT started_at FROM qc_inspections WHERE id=$1", [assigned])).started_at); assert.strictEqual((await row("SELECT id FROM product_drawings WHERE id=$1", [drawing])).id, drawing);
    });
    await check("Production staff do their own repairs and see nothing else", async () => {
      assert.strictEqual(await staff("admin"), true); await ok(addUser, "admin", "POST", { email: `w_${runId}@test.internal`, fullName: "Worker Two", roleId: "PRODUCTION_STAFF", initialPassword: PW }); assert.deepStrictEqual((await ok(repairs, "worker", "GET")).reworkOrders.map((r: Any) => r.rework_number), ["RW-30-1"]); assert.strictEqual((await call(repair, "worker", "GET", undefined, otherRework)).status, 404); assert.strictEqual((await call(updateRepair, "worker", "PATCH", { status: "in_progress" }, otherRework)).status, 403);
      await ok(updateRepair, "worker", "PATCH", { status: "in_progress" }, rework); const p = await ok(upload, "worker", "POST", { inspectionId: old, reworkOrderId: rework, pieceNumber: 1, evidenceType: "rework_after", originalImageBase64: `data:image/jpeg;base64,${image}` }); assert.strictEqual((await raw(photo, "worker", "GET", undefined, p.evidence.id)).status, 200); await ok(updateRepair, "worker", "PATCH", { status: "completed", reworkNotes: "Sanded" }, rework); assert.strictEqual((await call(updateRepair, "worker", "PATCH", { status: "awaiting_reinspection" }, rework)).status, 403);
      const foreign = (await row("SELECT id FROM qc_evidence WHERE tenant_id=$1 AND inspection_id=$2 LIMIT 1", [tenant, assigned])).id; assert.strictEqual((await raw(photo, "worker", "GET", undefined, foreign)).status, 404); for (const h of [orders, companies, dashboard, inspectors] as Handler[]) assert.strictEqual((await call(h, "worker", "GET")).status, 403);
      assert.deepStrictEqual(["/", "/orders", "/customers", "/products", "/qc/inline", "/workspace/rework", "/complaints", "/production", "/team"].filter((x) => canOpenWorkspace(x, "PRODUCTION_STAFF")), ["/", "/workspace/rework", "/complaints"]); assert.strictEqual(ROLE_DEFINITIONS.PRODUCTION_STAFF.permissions.length, 4);
    });
  }
  console.log(`\n  M30 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
