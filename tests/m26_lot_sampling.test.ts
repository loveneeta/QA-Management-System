import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { acceptancePlan, judgeSample, samplingOptions } from "../src/lib/qc/acceptance";
import { acceptanceReady } from "../src/lib/qc/acceptance-db";
import { GET as logoGet, PUT as logoPut } from "../src/app/api/company/logo/route";
import { GET as offer } from "../src/app/api/qc/acceptance/route";
import { GET as report } from "../src/app/api/qc/inspections/[id]/report/route";
import { POST as amend } from "../src/app/api/qc/inspections/[id]/amendments/route";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { POST as start } from "../src/app/api/qc/inspections/route";

type Any = any;
const PASSWORD = "M26-Test-Only-Pass!";
async function run() {
  console.log("\n  M26 — ACCEPTING A LOT ON A SAMPLE, AND THE COMPANY LOGO\n");
  let passed = 0, failed = 0, skipped = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), client = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await client.query(sql, v)).rows[0].id as string;
  let tenant = "", product = "", order = "", n = 0; const ids: Record<string, string> = {}, s: Record<string, string> = {}, line: Record<string, string> = {};
  try {
    const hash = await hashPassword(PASSWORD);
    await client.query("BEGIN;"); await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenant = await one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, 'M26 Tenant', $2, 'M26', 'active') RETURNING id`, [`M26_${runId}`, `m26-${runId}.test`]);
    for (const [name, role] of [["manager", "QA_MANAGER"], ["inspector", "QA_INSPECTOR"], ["admin", "COMPANY_ADMIN"]]) { ids[name] = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [`m26_${name}_${runId}@test.internal`, hash, `M26 ${name}`]);
      await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[name], role]); }
    const cat = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, 'C', 'Chairs') RETURNING id`, [tenant]);
    product = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status, length_mm, width_mm, height_mm, tolerance_mm) VALUES ($1, $2, 'CH-26', 'Oak chair', 'active', 400, 400, 900, 2) RETURNING id`, [tenant, cat]);
    order = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, 'PO-26', 'in_production', CURRENT_DATE + 9) RETURNING id`, [tenant]);
    for (const [name, qty] of [["good", 5000], ["bad", 5000], ["small", 100], ["guard", 5000]] as const) {
      line[name] = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, $4, 'in_production') RETURNING id`, [tenant, order, product, qty]);
      for (const stage of ["inline", "midline"]) await client.query(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, production_progress_pct) VALUES ($1, $2, $3, $4, $5, $6, $7, 'approved', 5, 5, 0, 0, 100)`, [tenant, `QC-26-${++n}`, order, line[name], product, ids.inspector, stage]);
    }
    await client.query("COMMIT;");
  } catch (e) { await client.query("ROLLBACK;"); throw e; } finally { client.release(); }
  for (const [name, role] of [["manager", "QA_MANAGER"], ["inspector", "QA_INSPECTOR"], ["admin", "COMPANY_ADMIN"]]) s[name] = (await createSession({ userId: ids[name], tenantId: tenant, roleId: role })).sessionId;
  const rq = (path: string, who: string, method = "GET", body?: unknown) => new NextRequest(`http://localhost:3000${path}`, { method, headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE_NAME}=${s[who]}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const at = (id: string) => ({ params: Promise.resolve({ id }) });
  const begin = async (name: string, acceptance: unknown) => { const r = await start(rq("/api/qc/inspections", "inspector", "POST", { stage: "final", orderId: order, orderItemId: line[name], acceptance })); return { status: r.status, body: (await r.json()) as Any }; };
  const offered = async (name: string) => (await (await offer(rq(`/api/qc/acceptance?orderItemId=${line[name]}`, "inspector"))).json()) as Any;
  /** Finishes the checks and records bad pieces: [piece, severity, action]. */
  const submit = async (id: string, bad: [number, string, string][]) => {
    await adminPool.query("UPDATE qc_inspection_items SET verified_at=now(),measured_value=nominal_value WHERE inspection_id=$1", [id]);
    for (const [piece, severity, action] of bad) await adminPool.query("INSERT INTO qc_defects (tenant_id,inspection_id,piece_number,defect_code,defect_category,severity,description,action_recommended) VALUES ($1,$2,$3,'STD-FINISH','Finish',$4,'Uneven polish',$5)", [tenant, id, piece, severity, action]);
    const scrap = new Set(bad.filter((b) => b[2] === "scrap_reject").map((b) => b[0])).size, fix = new Set(bad.map((b) => b[0])).size - scrap;
    await adminPool.query("UPDATE qc_inspections SET status='submitted',submitted_at=now(),accepted_quantity=inspected_quantity-$2-$3,rework_quantity=$2,rejected_quantity=$3 WHERE id=$1", [id, fix, scrap]);
  };
  const decide = async (id: string, decision: string) => { const r = await approve(rq(`/api/qc/inspections/${id}/approve`, "manager", "POST", { decision, notes: "Reviewed", password: PASSWORD, packagingVerified: true, labelingVerified: true, customerRequirementsVerified: true }), at(id)); return { status: r.status, body: (await r.json()) as Any }; };
  const spread = (count: number, severity: string, from = 1): [number, string, string][] => Array.from({ length: count }, (_, i) => [from + i, severity, "rework"]);

  await check("Sample sizes and limits follow the published table", async () => {
    const plan = (lot: number, level: "normal" | "strict") => { const p = acceptancePlan(lot, level)!; return [p.code, p.sample, p.limits.critical, p.limits.major, p.limits.minor]; };
    for (const [lot, normal, strict] of [[151, ["G", 32, 0, 2, 3], ["G", 32, 0, 1, 2]], [500, ["H", 50, 0, 3, 5], ["H", 50, 0, 2, 3]], [501, ["J", 80, 0, 5, 7], ["J", 80, 0, 3, 5]], [3200, ["K", 125, 0, 7, 10], ["K", 125, 0, 5, 7]], [5000, ["L", 200, 0, 10, 14], ["L", 200, 0, 7, 10]], [35000, ["M", 315, 0, 14, 21], ["M", 315, 0, 10, 14]]] as const) { assert.deepStrictEqual(plan(lot, "normal"), normal); assert.deepStrictEqual(plan(lot, "strict"), strict); }
    assert.strictEqual(acceptancePlan(150, "normal"), null); assert.strictEqual(acceptancePlan(35001, "normal"), null);
    assert.deepStrictEqual(samplingOptions(5000, 1).levels, ["strict"]); assert.deepStrictEqual(samplingOptions(5000, 2).levels, []);
  });
  await check("Each bad piece counts once under its worst defect, and one critical fails the lot", async () => {
    const { limits } = acceptancePlan(5000, "normal")!, d = (piece_number: number, severity: string) => ({ piece_number, severity });
    assert.deepStrictEqual(judgeSample({ limits }, [d(1, "minor"), d(1, "major"), d(2, "minor")], [1, 3]).found, { critical: 0, major: 2, minor: 1 });
    assert.strictEqual(judgeSample({ limits }, Array.from({ length: 10 }, (_, i) => d(i, "major"))).passed, true); assert.deepStrictEqual(judgeSample({ limits }, Array.from({ length: 11 }, (_, i) => d(i, "major"))).over, ["major"]);
    assert.strictEqual(judgeSample({ limits }, [d(1, "critical")]).passed, false);
  });
  await check("Only a company admin sets the logo; it is private to the company and refuses other files", async () => {
    const image = `data:image/png;base64,${(await sharp({ create: { width: 300, height: 120, channels: 3, background: "#222" } }).png().toBuffer()).toString("base64")}`;
    assert.strictEqual((await logoGet(rq("/api/company/logo", "inspector"))).status, 404);
    assert.strictEqual((await logoPut(rq("/api/company/logo", "manager", "PUT", { image }))).status, 403);
    assert.strictEqual((await logoPut(rq("/api/company/logo", "admin", "PUT", { image: `data:image/png;base64,${Buffer.from("<svg/>").toString("base64")}` }))).status, 400);
    assert.strictEqual((await logoPut(rq("/api/company/logo", "admin", "PUT", { image }))).status, 200);
    const shown = await logoGet(rq("/api/company/logo", "inspector")); assert.strictEqual(shown.status, 200); assert.strictEqual(shown.headers.get("content-type"), "image/png");
    assert.strictEqual((await logoGet(new NextRequest("http://localhost:3000/api/company/logo"))).status, 401);
  });
  await check("A piece with two repairs is cleared once, after both have passed", async () => {
    const insert = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows[0].id as string;
    const first = await insert(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity) VALUES ($1, 'QC-26-TWO', $2, $3, $4, $5, 'final', 'rework_required', 1, 0, 1, 0) RETURNING id`, [tenant, order, line.small, product, ids.inspector]);
    const repairs: string[] = []; for (const no of [1, 2]) repairs.push(await insert(`INSERT INTO rework_orders (tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id, piece_number, defect_category, defect_description, rework_status) VALUES ($1, $2, $3, $4, $5, $6, 7, 'Finish', 'Scratch', 'awaiting_reinspection') RETURNING id`, [tenant, `RW-26-${no}`, first, order, line.small, product]));
    const cleared = async () => (await adminPool.query("SELECT final_qc_cleared_quantity q FROM production_order_items WHERE id=$1", [line.small])).rows[0].q;
    for (const [i, repair] of repairs.entries()) {
      const again = await insert(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, is_reinspection, rework_order_id) VALUES ($1, $2, $3, $4, $5, $6, 'final', 'submitted', 1, 1, 0, 0, true, $7) RETURNING id`, [tenant, `QC-26-RE${i}`, order, line.small, product, ids.inspector, repair]);
      const done = await decide(again, "approved"); assert.strictEqual(done.status, 200, JSON.stringify(done.body)); assert.strictEqual(await cleared(), i);
    }
  });
  const ready = await withTenantContext({ tenantId: tenant, userId: ids.manager, isSuperAdmin: false }, acceptanceReady);
  if (!ready) {
    await check("Before the database update the option is off and cannot be forced", async () => {
      assert.deepStrictEqual(await offered("good"), { ready: false }); assert.strictEqual((await begin("good", { level: "normal", lotFinished: true })).status, 409);
    });
    skipped = 6; console.log("  [SKIP] 6 checks need the database update: npm run db:migrate:sampling");
  } else {
    let id = "";
    await check("A 5,000 piece lot starts a 200 piece sample, measures 8, and holds the whole lot", async () => {
      assert.strictEqual((await begin("good", { level: "normal" })).status, 400, "the lot must be finished"); assert.match((await offered("small")).reason, /piece by piece/);
      const made = await begin("good", { level: "normal", lotFinished: true }); assert.strictEqual(made.status, 201, JSON.stringify(made.body)); id = made.body.inspection.id; assert.strictEqual(made.body.inspection.inspected_quantity, 200);
      const items = (await adminPool.query("SELECT item_type,max(piece_number) top FROM qc_inspection_items WHERE inspection_id=$1 GROUP BY 1", [id])).rows; assert.strictEqual(items.find((i) => i.item_type === "measurement").top, 8); assert.strictEqual(items.find((i) => i.item_type === "checklist").top, 200);
      assert.strictEqual((await offered("good")).lotSize, 0); assert.ok((await begin("good", { level: "normal", lotFinished: true })).status >= 400);
    });
    await check("A sample within its limits clears the lot less the bad pieces, and its counts cannot be amended", async () => {
      await submit(id, [...spread(9, "major"), [30, "minor", "scrap_reject"]]);
      const done = await decide(id, "approved"); assert.strictEqual(done.status, 200, JSON.stringify(done.body)); assert.strictEqual(done.body.createdReworkIds.length, 9);
      const row = (await adminPool.query("SELECT c.cleared_quantity,i.final_qc_cleared_quantity total FROM qc_dispatch_clearances c JOIN production_order_items i ON i.id=c.order_item_id WHERE c.inspection_id=$1", [id])).rows[0]; assert.deepStrictEqual(row, { cleared_quantity: 4990, total: 4990 });
      const { report: r } = await (await report(rq(`/api/qc/inspections/${id}/report`, "manager"), at(id))).json(); assert.strictEqual(r.sample.found.major, 9); assert.match(r.verdict.text, /lot of 5000 is accepted/);
      const pdf = await report(rq(`/api/qc/inspections/${id}/report?format=pdf`, "manager"), at(id)); assert.strictEqual(pdf.status, 200); assert.ok((await pdf.arrayBuffer()).byteLength > 2000);
      const change = await amend(rq(`/api/qc/inspections/${id}/amendments`, "manager", "POST", { action: "request", reason: "Recount of the sample", proposedChanges: { acceptedQuantity: 200, reworkQuantity: 0, rejectedQuantity: 0 } }), at(id)); assert.strictEqual(change.status, 409);
    });
    await check("A sample over its limits cannot be accepted, and the lot stays held", async () => {
      id = (await begin("bad", { level: "normal", lotFinished: true })).body.inspection.id; await submit(id, spread(11, "major"));
      const no = await decide(id, "approved"); assert.strictEqual(no.status, 409); assert.match(no.body.error, /over its limit for major/);
      assert.strictEqual((await decide(id, "rework_required")).status, 200);
      assert.strictEqual((await adminPool.query("SELECT final_qc_cleared_quantity q FROM production_order_items WHERE id=$1", [line.bad])).rows[0].q, 0);
    });
    await check("After a failure: strict limits and an explanation; after two, every piece", async () => {
      const next = await offered("bad"); assert.deepStrictEqual(next.levels, ["strict"]); assert.strictEqual(next.lotSize, 4989);
      assert.strictEqual((await begin("bad", { level: "normal", lotFinished: true })).status, 409); assert.strictEqual((await begin("bad", { level: "strict", lotFinished: true })).status, 400);
      const again = await begin("bad", { level: "strict", lotFinished: true, correction: "Sorted the whole lot by hand" }); assert.strictEqual(again.status, 201); await submit(again.body.inspection.id, [[1, "critical", "rework"]]);
      assert.strictEqual((await decide(again.body.inspection.id, "approved")).status, 409); assert.strictEqual((await decide(again.body.inspection.id, "rejected")).status, 200);
      assert.match((await offered("bad")).reason, /every piece/); assert.strictEqual((await begin("bad", { level: "strict", lotFinished: true, correction: "Sorted again" })).status, 409);
    });
    await check("The database refuses a failed sample or too many pieces even if the app asks", async () => {
      id = (await begin("guard", { level: "normal", lotFinished: true })).body.inspection.id; await submit(id, spread(11, "major")); await adminPool.query("UPDATE qc_inspections SET status='approved' WHERE id=$1", [id]);
      const clear = (q: number) => adminPool.query("INSERT INTO qc_dispatch_clearances (tenant_id,clearance_number,inspection_id,order_id,order_item_id,product_id,approved_by,cleared_quantity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [tenant, `X-${runId}-${q}`, id, order, line.guard, product, ids.manager, q]);
      await assert.rejects(clear(4989), /sample failed its limits/); await adminPool.query("DELETE FROM qc_defects WHERE inspection_id=$1 AND piece_number=11", [id]);
      await assert.rejects(clear(4990), /cannot exceed the sampled lot/); await clear(4989);
    });
    await check("Without a sample plan the old rule still holds: only checked pieces are cleared", async () => {
      const r = await start(rq("/api/qc/inspections", "inspector", "POST", { stage: "final", orderId: order, orderItemId: line.small, inspectedQuantity: 20 })); assert.strictEqual(r.status, 201); id = (await r.json()).inspection.id; await submit(id, []);
      assert.strictEqual((await decide(id, "approved")).status, 200); assert.strictEqual((await adminPool.query("SELECT cleared_quantity q FROM qc_dispatch_clearances WHERE inspection_id=$1", [id])).rows[0].q, 20);
      await assert.rejects(adminPool.query("INSERT INTO qc_dispatch_clearances (tenant_id,clearance_number,inspection_id,order_id,order_item_id,product_id,approved_by,cleared_quantity) VALUES ($1,$2,$3,$4,$5,$6,$7,21)", [tenant, `Y-${runId}`, id, order, line.small, product, ids.manager]), /cannot exceed inspection accepted/);
    });
  }
  console.log(`\n  M26 TEST RESULTS: ${passed} PASSED, ${failed} FAILED${skipped ? `, ${skipped} SKIPPED` : ""}\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
