import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool, withTenantContext } from "../src/db";
import { passwordProblem, hashPassword } from "../src/lib/auth/password";
import { createPasswordResetToken } from "../src/lib/auth/password-reset";
import { createSession, getSession, sessionDigest, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { clearExpired } from "../src/lib/housekeeping";
import { isoReady } from "../src/lib/iso/suppliers";
import { STARTERS } from "../src/lib/iso/starters";
import { noticeHref } from "../src/lib/notify";
import { scanQualityAlerts } from "../src/lib/quality/alerts";
import { GET as me } from "../src/app/api/auth/me/route";
import { POST as login } from "../src/app/api/auth/login/route";
import { DELETE as endOthers, POST as changePassword } from "../src/app/api/auth/password/route";
import { POST as reset } from "../src/app/api/auth/reset-password/route";
import { GET as readIso, POST as saveIso } from "../src/app/api/iso/route";
import { POST as manufacture } from "../src/app/api/manufacturing/route";
import { GET as inspections } from "../src/app/api/qc/inspections/route";
import { GET as reworks } from "../src/app/api/qc/rework/route";
import { POST as addUser } from "../src/app/api/users/route";
import { POST as resetLink } from "../src/app/api/users/[id]/reset-link/route";

type Any = any;
type Handler = (req: NextRequest, ctx: Any) => Promise<Response>;
async function run() {
  console.log("\n  M29 — SIGN-IN SAFETY, ISO 9001 RECORDS AND LONG LISTS\n");
  let passed = 0, failed = 0;
  async function check(name: string, fn: () => Promise<void>) { try { await fn(); console.log(`  [PASS] ${name}`); passed++; } catch (e) { console.error(`  [FAIL] ${name} — ${e instanceof Error ? e.message : String(e)}`); failed++; } }
  const runId = crypto.randomBytes(4).toString("hex"), PW = "teak chair morning 28", ids: Record<string, string> = {}, tokens: Record<string, string> = {}, c = await adminPool.connect();
  const one = async (sql: string, v: unknown[]) => (await c.query(sql, v)).rows[0].id as string, mail = (n: string) => `m29_${n}_${runId}@test.internal`;
  const people = { admin: "COMPANY_ADMIN", manager: "QA_MANAGER", inspector: "QA_INSPECTOR", supervisor: "PRODUCTION_SUPERVISOR", reporter: "EMPLOYEE_REPORTER", auditor: "AUDITOR" };
  let tenant = "", other = "", order = "", line = "", product = "", supplier = "", customer = "";
  try {
    const hash = await hashPassword(PW); await c.query("BEGIN;"); await c.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const company = (n: string) => one(`INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $1, $2, 'M29', 'active') RETURNING id`, [`M29${n}_${runId}`, `m29${n}-${runId}.test`]);
    tenant = await company(""); other = await company("B");
    for (const [n, r] of Object.entries(people)) { ids[n] = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`, [mail(n), hash, `M29 ${n}`]); await c.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, ids[n], r]); }
    ids.outsider = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, 'M29 outsider', 'active', false) RETURNING id`, [mail("outsider"), hash]); await c.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, 'COMPANY_ADMIN', 'active')`, [other, ids.outsider]);
    customer = await one(`INSERT INTO customers (tenant_id, code, name, status) VALUES ($1, 'C1', 'Oak Export', 'active') RETURNING id`, [tenant]); product = await one(`INSERT INTO products (tenant_id, sku, name, status) VALUES ($1, 'CH-29', 'Oak chair', 'active') RETURNING id`, [tenant]);
    order = await one(`INSERT INTO production_orders (tenant_id, customer_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'PO-29', 'in_production', CURRENT_DATE + 9) RETURNING id`, [tenant, customer]); line = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status) VALUES ($1, $2, $3, 100, 'LOT-001', 'pending_inline_qc') RETURNING id`, [tenant, order, product]);
    supplier = await one(`INSERT INTO manufacturing_suppliers (tenant_id, name, created_by) VALUES ($1, 'Mango Mill', $2) RETURNING id`, [tenant, ids.manager]);
    await c.query(`INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, created_at)
      SELECT $1, 'QC-29-'||n, $2, $3, $4, $5, 'component', 'approved', 1, 1, 0, 0, now()-n*interval '1 minute' FROM generate_series(1,305) n`, [tenant, order, line, product, ids.inspector]);
    await c.query("COMMIT;");
  } catch (e) { await c.query("ROLLBACK;"); throw e; } finally { c.release(); }
  for (const n of [...Object.keys(people), "outsider"]) tokens[n] = (await createSession({ userId: ids[n], tenantId: n === "outsider" ? other : tenant, roleId: n === "outsider" ? "COMPANY_ADMIN" : people[n as keyof typeof people] })).sessionId;
  const request = (who: string | null, method: string, body?: unknown, query = "", ip = "10.9.0.1") => new NextRequest(`http://localhost:3000/x${query}`, { method, headers: { "Content-Type": "application/json", "x-forwarded-for": ip, ...(who ? { Cookie: `${SESSION_COOKIE_NAME}=${tokens[who] || who}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const call = async (h: Handler, who: string | null, method: string, body?: unknown, query = "", id = "", ip?: string) => { const r = await h(request(who, method, body, query, ip), { params: Promise.resolve({ id }) }); return { status: r.status, body: (await r.json()) as Any }; };
  const row = async (sql: string, v: unknown[]) => (await adminPool.query(sql, v)).rows[0];
  const day = async (n: number) => (await row("SELECT (current_date+$1::int)::text d", [n])).d as string;

  await check("The database and the activity log never hold a usable session", async () => {
    const r = await call(login, null, "POST", { email: mail("auditor"), password: PW }); assert.strictEqual(r.status, 200);
    assert.strictEqual((await row("SELECT count(*)::int n FROM sessions WHERE id=$1", [tokens.admin])).n, 0); assert.strictEqual((await row("SELECT count(*)::int n FROM sessions WHERE id=$1", [sessionDigest(tokens.admin)])).n, 1);
    const logged = (await row("SELECT entity_id FROM audit_logs WHERE user_id=$1 AND action='AUTH_LOGIN_SUCCESS' ORDER BY created_at DESC LIMIT 1", [ids.auditor])).entity_id; assert.strictEqual(await getSession(logged), null); assert.ok(await getSession(tokens.admin));
  });
  await check("Guessing one account's password is stopped even from many addresses", async () => {
    let status = 0; for (let i = 0; i < 31 && status !== 429; i++) status = (await call(login, null, "POST", { email: mail("ghost"), password: "wrong password" }, "", "", `10.8.0.${i}`)).status; assert.strictEqual(status, 429);
  });
  await check("New passwords must be hard to guess", async () => {
    for (const bad of ["short", "Password123!", "aaaaaaaaaaaa", "1234567890", "ravi.sharma-1"]) assert.ok(passwordProblem(bad, "ravi.sharma@x.test"), bad); assert.strictEqual(passwordProblem("teak chair morning 28", "ravi@x.test"), null);
    assert.strictEqual((await call(addUser, "admin", "POST", { email: mail("weak"), fullName: "Weak One", roleId: "QA_INSPECTOR", initialPassword: "Password1" })).status, 400);
  });
  await check("People choose their own password, and other devices are signed out", async () => {
    const made = await call(addUser, "admin", "POST", { email: mail("new"), fullName: "New Person", roleId: "QA_INSPECTOR", initialPassword: PW }); assert.strictEqual(made.status, 201); ids.fresh = made.body.user.id;
    const here = (await createSession({ userId: ids.fresh, tenantId: tenant, roleId: "QA_INSPECTOR" })).sessionId, phone = (await createSession({ userId: ids.fresh, tenantId: tenant, roleId: "QA_INSPECTOR" })).sessionId; assert.strictEqual((await call(me, here, "GET")).body.givenPassword, true);
    assert.strictEqual((await call(changePassword, here, "POST", { current: "not it at all", next: "walnut shelf evening 5" })).status, 403); assert.strictEqual((await call(changePassword, here, "POST", { current: PW, next: "Password123!" })).status, 400);
    const ok = await call(changePassword, here, "POST", { current: PW, next: "walnut shelf evening 5" }); assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.signedOut, 1); assert.ok(await getSession(here)); assert.strictEqual(await getSession(phone), null); assert.strictEqual((await call(me, here, "GET")).body.givenPassword, false); assert.strictEqual((await call(endOthers, here, "DELETE")).body.signedOut, 0);
  });
  await check("A reset link works once, and only an administrator of that company can make one", async () => {
    assert.strictEqual((await call(resetLink, "manager", "POST", undefined, "", ids.fresh)).status, 403); assert.strictEqual((await call(resetLink, "outsider", "POST", undefined, "", ids.fresh)).status, 404);
    const url = new URL((await call(resetLink, "admin", "POST", undefined, "", ids.fresh)).body.url), token = url.hash.slice(1); assert.match(token, /^[0-9a-f]{64}$/);
    assert.strictEqual((await call(reset, null, "POST", { token, newPassword: "Password12" })).status, 400, "weak password must not burn the link"); const both = await Promise.all([1, 2].map(() => call(reset, null, "POST", { token, newPassword: "cane basket market 9" }))); assert.deepStrictEqual(both.map((r) => r.status).sort(), [200, 400]);
    await adminPool.query("INSERT INTO tenant_memberships (tenant_id,user_id,role_id,status) VALUES ($1,$2,'AUDITOR','active')", [other, ids.fresh]); assert.strictEqual((await call(resetLink, "admin", "POST", undefined, "", ids.fresh)).status, 403);
  });
  await check("Only sign-ins that expired over a week ago are cleared", async () => {
    const add = (ago: number) => adminPool.query("INSERT INTO sessions(id,user_id,tenant_id,role_id,expires_at) VALUES($1,$2,$3,'AUDITOR',now()-$4*interval '1 day')", [sessionDigest(`${runId}${ago}`), ids.auditor, tenant, ago]); await add(1); await add(9); await clearExpired();
    assert.strictEqual((await row("SELECT count(*)::int n FROM sessions WHERE user_id=$1 AND expires_at<now()", [ids.auditor])).n, 1); assert.ok(await getSession(tokens.admin)); await createPasswordResetToken(ids.auditor);
  });
  await check("Long lists show the newest 300 and older records are found by searching", async () => {
    const all = (await call(inspections, "manager", "GET", undefined, "?stage=component")).body; assert.strictEqual(all.inspections.length, 300); assert.strictEqual(all.hasMore, true); assert.strictEqual(all.inspections[0].inspection_number, "QC-29-1"); assert.strictEqual(all.inspections[0].defect_count, 0);
    const old = (await call(inspections, "manager", "GET", undefined, "?stage=component,inline&q=QC-29-305")).body; assert.deepStrictEqual(old.inspections.map((i: Any) => i.inspection_number), ["QC-29-305"]); assert.strictEqual(old.hasMore, false); assert.strictEqual((await call(inspections, "manager", "GET", undefined, "?stage=ALL&q=100%25")).body.inspections.length, 0); assert.strictEqual((await call(reworks, "manager", "GET", undefined, "?q=none")).body.reworkOrders.length, 0);
  });
  await check("A failed query does not poison the next one, and stuck work is stopped", async () => {
    await assert.rejects(withTenantContext({ tenantId: tenant }, (x) => x.query("SELECT nothing_here"))); const r = await withTenantContext({ tenantId: tenant, userId: ids.admin }, async (x) => (await x.query("SELECT current_setting('statement_timeout') s,current_setting('app.user_id') u")).rows[0]); assert.deepStrictEqual(r, { s: "1min", u: ids.admin });
  });
  if (!(await withTenantContext({ tenantId: tenant }, isoReady))) {
    await check("Before the database update the ISO page says so", async () => { const r = await call(readIso, "manager", "GET", undefined, "?part=overview"); assert.strictEqual(r.status, 409); assert.match(r.body.error, /one database update/); });
    console.log("  [SKIP] 7 checks need the database update: npm run db:migrate:quality-system");
  } else {
    const save = async (who: string, v: unknown) => { const r = await call(saveIso, who, "POST", v); assert.strictEqual(r.status, 200, `${(v as Any).action}: ${r.status} ${r.body.error}`); return r.body.id as string; };
    const refuse = async (who: string, v: unknown, status: number, why?: RegExp) => { const r = await call(saveIso, who, "POST", v); assert.strictEqual(r.status, status, `${(v as Any).action}: ${r.status} ${r.body.error}`); if (why) assert.match(r.body.error, why); };
    const part = async (who: string, p: string) => (await call(readIso, who, "GET", undefined, `?part=${p}`)).body, soon = await day(9), past = await day(-3);
    let doc = "";
    await check("Documents: drafts, a second person signs, versions replace each other", async () => {
      await save("manager", { action: "starters" }); await refuse("manager", { action: "starters" }, 409); const drafts = (await part("auditor", "documents")).documents; assert.strictEqual(drafts.length, STARTERS.length);
      doc = await save("manager", { action: "document", code: "wi-1", kind: "procedure", title: "Sanding", body: "Sand to 240 grit [when]." }); await refuse("manager", { action: "approveDocument", id: doc, password: PW }, 409, /Somebody else/); await refuse("admin", { action: "approveDocument", id: doc, password: PW }, 409, /brackets/);
      await save("manager", { action: "document", id: doc, code: "WI-1", kind: "procedure", title: "Sanding", body: "Sand to 240 grit before polish." }); await refuse("admin", { action: "approveDocument", id: doc, password: "wrong one here" }, 403); await save("admin", { action: "approveDocument", id: doc, password: PW }); await refuse("manager", { action: "document", id: doc, code: "WI-1", kind: "procedure", title: "X changed", body: "Changed after approval" }, 409, /new version/);
      await assert.rejects(adminPool.query("UPDATE controlled_documents SET body='x' WHERE id=$1", [doc]), /cannot be changed/); const two = await save("manager", { action: "document", code: "WI-1", kind: "procedure", title: "Sanding", body: "Sand to 320 grit before polish." }); await save("admin", { action: "approveDocument", id: two, password: PW });
      const list = (await part("manager", "documents")).documents.filter((d: Any) => d.code === "WI-1"); assert.deepStrictEqual(list.map((d: Any) => [d.version, d.status]), [[2, "approved"], [1, "superseded"]]); doc = two; assert.strictEqual((await row("SELECT count(*)::int n FROM audit_logs WHERE tenant_id=$1 AND action='ELECTRONIC_SIGNATURE' AND entity_type='controlled_document'", [tenant])).n, 2);
    });
    await check("Training: each person confirms only their own reading, and sees nothing else", async () => {
      await save("manager", { action: "assign", id: doc, userIds: [ids.reporter, ids.inspector], dueDate: past }); const mine = await part("reporter", "training"); assert.strictEqual(mine.mine.length, 1); assert.strictEqual(mine.all, undefined); assert.strictEqual(mine.people, undefined);
      for (const p of ["overview", "documents", "risks", "feedback"]) assert.strictEqual((await call(readIso, "reporter", "GET", undefined, `?part=${p}`)).status, 403, p); await refuse("inspector", { action: "read", id: mine.mine[0].id }, 409); await save("reporter", { action: "read", id: mine.mine[0].id }); await refuse("reporter", { action: "read", id: mine.mine[0].id }, 409);
      await withTenantContext({ tenantId: tenant, isSuperAdmin: true }, (x) => scanQualityAlerts(x, tenant)); const n = await row("SELECT dedupe_key FROM quality_notifications WHERE user_id=$1 AND kind='iso_overdue'", [ids.inspector]); assert.strictEqual(noticeHref(n.dedupe_key, null), "/iso?tab=training");
    });
    await check("Audits: findings are closed by their owner before the audit can finish", async () => {
      const a = await save("manager", { action: "audit", title: "Dispatch audit", scope: "Final QC and dispatch", plannedDate: await day(0), auditorId: ids.auditor }), f = await save("auditor", { action: "finding", auditId: a, description: "Two clearances without a photo", severity: "major", ownerId: ids.supervisor, dueDate: soon });
      await refuse("inspector", { action: "finding", auditId: a, description: "Not my audit at all", severity: "minor", ownerId: ids.supervisor, dueDate: soon }, 403); await refuse("auditor", { action: "closeAudit", id: a, conclusion: "All fine now" }, 409, /every finding/); await refuse("reporter", { action: "closeFinding", id: f, note: "Not mine to close" }, 403); await save("supervisor", { action: "closeFinding", id: f, note: "Photos added and checked" }); await save("auditor", { action: "closeAudit", id: a, conclusion: "Process followed" }); await refuse("manager", { action: "audit", id: a, title: "Changed", scope: "Changed", plannedDate: soon, auditorId: ids.auditor }, 409);
    });
    await check("Management review freezes its figures and is signed", async () => {
      const r = await save("manager", { action: "review", periodStart: await day(-90), periodEnd: await day(0), summary: "Discussed quality results" }); const x = await save("manager", { action: "reviewAction", reviewId: r, description: "Buy a moisture meter", ownerId: ids.supervisor, dueDate: soon }); await save("supervisor", { action: "doneReviewAction", id: x, note: "Bought" });
      await save("admin", { action: "closeReview", id: r, password: PW }); await refuse("manager", { action: "review", id: r, periodStart: past, periodEnd: soon, summary: "Changed afterwards" }, 409); const got = (await part("auditor", "reviews")).reviews[0]; assert.strictEqual(got.snapshot.piecesInspected, 305); assert.strictEqual(got.closed_by, "M29 admin");
    });
    await check("Objectives, risks and feedback can be added and corrected by managers only", async () => {
      const o = { action: "objective", title: "Fewer repairs", measure: "Per 100 pieces", target: "Under 2", ownerId: ids.supervisor, dueDate: soon }, id = await save("manager", o); await save("manager", { ...o, id, current: "3", status: "achieved" }); await refuse("auditor", o, 403); await refuse("supervisor", o, 403); await refuse("manager", { ...o, ownerId: ids.outsider }, 400, /your team/);
      const r = { action: "risk", title: "Wet timber", category: "Materials", likelihood: 4, severity: 4, mitigation: "Measure moisture", ownerId: ids.supervisor, dueDate: soon }, risk = await save("manager", r); await refuse("manager", { ...r, id: risk, status: "closed" }, 400, /checked/); await save("manager", { ...r, id: risk, status: "closed", verification: "Three dry lots" }); await save("manager", { action: "feedback", customerId: customer, receivedOn: await day(0), score: 4, channel: "email", comment: "Good" }); assert.strictEqual((await part("auditor", "feedback")).feedback[0].customer, "Oak Export");
    });
    await check("A blocked supplier gets no new work until approved again", async () => {
      const decide = (status: string) => save("manager", { action: "supplier", supplierId: supplier, status, scope: "Mango wood", note: "Decision after samples" }), plan = () => call(manufacture, "admin", "POST", { action: "plan", orderItemId: line, routing: { sourcing: "outsource", entryStage: "supplier", supplierId: supplier } }); await decide("blocked"); const no = await plan(); assert.ok(no.status >= 400 && no.status < 500, `${no.status}`); assert.match(no.body.error, /blocked supplier/);
      const s = { action: "scar", supplierId: supplier, issue: "Cracked boards", ownerId: ids.supervisor, dueDate: soon }, id = await save("manager", s); await refuse("manager", { ...s, id, status: "closed" }, 400, /cause/); await save("manager", { ...s, id, status: "closed", rootCause: "Fast drying", corrective: "Slower kiln", verification: "Next lot checked" }); await decide("approved"); assert.ok((await plan()).status < 300);
    });
    await check("The overview shows what is there and what is missing, for this company only", async () => {
      const list = (await part("auditor", "overview")).clauses as Any[], ok = (x: string) => list.find((i) => i.clause === x).ok; for (const x of ["7.5", "8.4", "9.1.2", "9.2", "9.3"]) assert.strictEqual(ok(x), true, x); for (const x of ["4.3", "5.2", "7.1.5", "7.2"]) assert.strictEqual(ok(x), false, x);
      const theirs = await part("outsider", "overview"); assert.strictEqual(theirs.clauses.filter((x: Any) => x.ok).length, 1, "only 8.7, nothing waiting"); assert.strictEqual((await part("outsider", "documents")).documents.length, 0); await refuse("outsider", { action: "assign", id: doc, userIds: [ids.outsider], dueDate: soon }, 409);
    });
  }
  console.log(`\n  M29 TEST RESULTS: ${passed} PASSED, ${failed} FAILED\n`); process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
