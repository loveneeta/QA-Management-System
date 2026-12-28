import assert from "node:assert";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { COMPLAINT_TRANSITIONS } from "../src/lib/complaints/status";
import { COMPLAINT_COLUMNS } from "../src/lib/quality/case-stages";
import { calendarDay, homeTasks } from "../src/lib/operations/home-tasks";
import { POST as approve } from "../src/app/api/qc/inspections/[id]/approve/route";
import { GET as complaintsGet, PATCH as complaintsPatch } from "../src/app/api/complaints/route";
import { GET as qualityGet, POST as qualityPost } from "../src/app/api/quality/route";
import { GET as recordGet } from "../src/app/api/quality/cases/[id]/route";
import { GET as operationsGet } from "../src/app/api/operations/route";
import { GET as statusGet } from "../src/app/api/system/security-status/route";
import { summarizeChecks } from "../src/lib/security/readiness";
import { LocalStorageProvider, setStorageProviderForTesting } from "../src/lib/storage";
import { POST as releasePost } from "../src/app/api/system/release-signoff/route";

const PASSWORD = "M19TestPass!2026";
function request(path: string, method: string, sessionId: string, body?: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Host: "localhost:3000", Cookie: `${SESSION_COOKIE_NAME}=${sessionId}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function run() {
  console.log("\n  M19 — SIGNED APPROVALS, HOME, BOARDS & RECORD PAGES\n");
  let passed = 0;
  let failed = 0;
  async function check(name: string, fn: () => Promise<void> | void) {
    try { await fn(); console.log(`  [PASS] ${name}`); passed++; }
    catch (err) { console.error(`  [FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`); failed++; }
  }

  const runId = crypto.randomBytes(4).toString("hex");
  const passwordHash = await hashPassword(PASSWORD);
  const client = await adminPool.connect();
  const one = async (sql: string, values: unknown[]) => (await client.query(sql, values)).rows[0].id as string;
  const user = async (tenant: string, name: string, role: string) => {
    const id = await one(`INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, $3, 'active', false) RETURNING id`,
      [`m19_${name}_${runId}@test.internal`, passwordHash, `M19 ${name}`]);
    await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`, [tenant, id, role]);
    return id;
  };
  let tenant = "", other = "", manager = "", locked = "", inspector = "", outsider = "", complaint = "", capa = "", openAction = "";
  let productId = "", orderId = "", department = "";
  const inspections: string[] = [];
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const company = (code: string) => one(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M19-WM', 'active') RETURNING id`,
      [`${code}_${runId}`, `${code} Tenant ${runId}`, `${code.toLowerCase()}-${runId}.test`]);
    tenant = await company("M19"); other = await company("M19B");
    manager = await user(tenant, "manager", "QA_MANAGER");
    locked = await user(tenant, "locked", "QA_MANAGER");
    inspector = await user(tenant, "inspector", "QA_INSPECTOR");
    outsider = await user(other, "outsider", "QA_MANAGER");
    department = await one(`INSERT INTO factory_departments (tenant_id, code, name) VALUES ($1, $2, 'Polishing') RETURNING id`, [tenant, `DEP-${runId}`]);
    const category = await one(`INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Tables') RETURNING id`, [tenant, `CAT-${runId}`]);
    productId = await one(`INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, $3, 'Oak Table', 'active') RETURNING id`, [tenant, category, `SKU-${runId}`]);
    orderId = await one(`INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'in_production', CURRENT_DATE + 14) RETURNING id`, [tenant, `ORD-${runId}`]);
    const item = await one(`INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 10, 'in_production') RETURNING id`, [tenant, orderId, productId]);
    for (let i = 0; i < 4; i++) inspections.push(await one(
      `INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status,
         inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity)
       VALUES ($1, $2, $3, $4, $5, $6, 'midline', 'submitted', 5, 5, 0, 0) RETURNING id`, [tenant, `QC-M19-${runId}-${i}`, orderId, item, productId, inspector]));
    const caseRow = (kind: string, title: string, status: string, owner: string | null, due: string | null) => one(
      `INSERT INTO quality_cases (tenant_id, kind, title, description, status, product_id, order_id, reporter_id, owner_id, department_id, due_date, corrective_action, defect_code)
       VALUES ($1, $2, $3, 'Reported during packing', $4, $5, $6, $7, $8, $9, $10::date, 'Repolished the top', 'SCRATCH') RETURNING id`,
      [tenant, kind, title, status, productId, orderId, inspector, owner, department, due]);
    complaint = await caseRow("complaint", "Scratched table top", "resolved", inspector, "2030-03-15");
    for (const [title, status] of [["Loose leg", "new"], ["Colour mismatch", "under_review"], ["Wobbly base", "in_progress"], ["Cracked veneer", "reopened"]])
      await caseRow("complaint", title, status, null, status === "in_progress" ? "2020-01-01" : null);
    capa = await caseRow("capa", "Stop scratches at packing", "assigned", locked, "2030-03-15");
    const action = (description: string, due: string, done: boolean) => one(
      `INSERT INTO quality_case_actions (tenant_id, case_id, description, owner_id, due_date, completed_at, completion_note)
       VALUES ($1, $2, $3, $4, $5::date, ${done ? "now()" : "NULL"}, ${done ? "'Fitted'" : "NULL"}) RETURNING id`, [tenant, capa, description, inspector, due]);
    openAction = await action("Train the packing team", "2030-03-10", false);
    await action("Replace worn felt pads", "2020-01-01", false);
    await action("Fit corner guards", "2020-01-01", true);
    await client.query("COMMIT;");
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
  }
  const session = async (userId: string, tenantId: string, roleId: string) => (await createSession({ userId, tenantId, roleId })).sessionId;
  const sManager = await session(manager, tenant, "QA_MANAGER");
  const sLocked = await session(locked, tenant, "QA_MANAGER");
  const sInspector = await session(inspector, tenant, "QA_INSPECTOR");
  const sOutsider = await session(outsider, other, "QA_MANAGER");
  const query = async (sql: string, values: unknown[]) => (await adminPool.query(sql, values)).rows;
  const decide = (id: string, sessionId: string, body: unknown) =>
    approve(request(`/api/qc/inspections/${id}/approve`, "POST", sessionId, body), { params: Promise.resolve({ id }) });
  const statusOf = async (id: string) => (await query("SELECT status FROM qc_inspections WHERE id = $1", [id]))[0].status;
  const signatures = (id: string) => query(
    "SELECT user_id, changes FROM audit_logs WHERE tenant_id = $1 AND action = 'ELECTRONIC_SIGNATURE' AND entity_id = $2 ORDER BY created_at", [tenant, id]);

  await check("Approval without a password is refused and changes nothing", async () => {
    const res = await decide(inspections[0], sManager, { decision: "approved" });
    assert.strictEqual(res.status, 400);
    assert.match((await res.json()).error, /password/i);
    assert.strictEqual(await statusOf(inspections[0]), "submitted");
  });
  await check("Approval with a wrong password is refused, logged, and changes nothing", async () => {
    const res = await decide(inspections[0], sManager, { decision: "approved", password: "WrongPass!2026" });
    assert.strictEqual(res.status, 403);
    assert.strictEqual(await statusOf(inspections[0]), "submitted");
    assert.strictEqual((await signatures(inspections[0])).length, 0);
    assert.strictEqual((await query("SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND action = 'ELECTRONIC_SIGNATURE_FAILED' AND user_id = $2", [tenant, manager])).length, 1);
  });
  await check("Rework and rejection need a reason", async () => {
    for (const decision of ["rework_required", "rejected"])
      assert.strictEqual((await decide(inspections[0], sManager, { decision, notes: "  ", password: PASSWORD })).status, 400);
    assert.strictEqual(await statusOf(inspections[0]), "submitted");
  });
  await check("Signed approval records who, what it means and why", async () => {
    const res = await decide(inspections[0], sManager, { decision: "approved", notes: "Sample measured", password: PASSWORD });
    assert.strictEqual(res.status, 200);
    const rows = await signatures(inspections[0]);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].user_id, manager);
    assert.deepStrictEqual(rows[0].changes, { signedBy: "M19 manager", method: "password", meaning: "Approved the inspection result", reason: "Sample measured" });
  });
  await check("A refused decision leaves no signature behind", async () => {
    assert.strictEqual((await decide(inspections[0], sManager, { decision: "approved", password: PASSWORD })).status, 409);
    assert.strictEqual((await signatures(inspections[0])).length, 1);
  });
  await check("Five wrong passwords lock signing, even with the right one", async () => {
    for (let i = 0; i < 5; i++) assert.strictEqual((await decide(inspections[1], sLocked, { decision: "approved", password: `WrongPass!${i}` })).status, 403);
    assert.strictEqual((await decide(inspections[1], sLocked, { decision: "approved", password: PASSWORD })).status, 429);
    assert.strictEqual(await statusOf(inspections[1]), "submitted");
  });
  await check("Release sign-off without a password is refused", async () => {
    const res = await releasePost(request("/api/system/release-signoff", "POST", sManager, { signerName: "M19", signerTitle: "QA", versionTag: "v0-test" }));
    assert.strictEqual(res.status, 400);
    assert.strictEqual((await query("SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND action = 'PRODUCTION_RELEASE_SIGNED_OFF'", [tenant])).length, 0);
  });
  const release = (extra: object = {}) => releasePost(request("/api/system/release-signoff", "POST", sManager,
    { signerName: "M19", signerTitle: "QA", versionTag: "v0-test", notes: "Test release", password: PASSWORD, ...extra }));
  const releases = async () => query("SELECT changes FROM audit_logs WHERE tenant_id = $1 AND action = 'PRODUCTION_RELEASE_SIGNED_OFF'", [tenant]);
  await check("A failed check blocks release sign-off, whatever the browser claims", async () => {
    class BrokenStorage extends LocalStorageProvider { async saveFile(): Promise<never> { throw new Error("disk full"); } }
    setStorageProviderForTesting(new BrokenStorage());
    try {
      const res = await release({ gatesOverride: { hasFailedGates: false } });
      assert.strictEqual(res.status, 412);
      const body = await res.json();
      assert.match(body.error, /Evidence storage/);
      assert.strictEqual(body.checks.find((c: { id: string }) => c.id === "evidence_privacy").status, "failed");
      assert.strictEqual((await releases()).length, 0);
      assert.strictEqual((await signatures("REL")).length, 0);
    } finally { setStorageProviderForTesting(null); }
  });
  await check("Release record lists each check that ran, with a matching count", async () => {
    const res = await release();
    const { certificate, error } = await res.json();
    assert.strictEqual(res.status, 200, error);
    const [{ changes }] = await releases();
    assert.deepStrictEqual(changes.checks, certificate.checks);
    assert.strictEqual(changes.readinessCheck, summarizeChecks(changes.checks));
    assert.ok(changes.checks.length > 0 && changes.checks.every((c: { status: string; detail: string }) => ["passed", "warning"].includes(c.status) && c.detail));
    const page = await (await statusGet(request("/api/system/security-status", "GET", sManager))).json();
    assert.deepStrictEqual(page.checklist.map((c: { id: string }) => c.id), changes.checks.map((c: { id: string }) => c.id));
    console.log(`         recorded: ${changes.readinessCheck}`);
    assert.strictEqual(summarizeChecks([{ id: "a", name: "A", status: "passed", detail: "" }, { id: "b", name: "B", status: "warning", detail: "" }, { id: "c", name: "C", status: "untested", detail: "" }]),
      "1 of 3 checks passed, 1 warning, 1 not tested");
  });
  await check("Closing a complaint must be signed", async () => {
    const body = { id: complaint, status: "closed", effectiveness: "Checked ten tables, no scratches" };
    assert.strictEqual((await complaintsPatch(request("/api/complaints", "PATCH", sManager, body))).status, 400);
    assert.strictEqual((await complaintsPatch(request("/api/complaints", "PATCH", sManager, { ...body, password: PASSWORD }))).status, 200);
    assert.strictEqual((await signatures(complaint)).length, 1);
  });
  await check("Only the action owner or a manager can complete an action from the board", async () => {
    const res = await qualityGet(request("/api/quality?view=actions", "GET", sInspector));
    assert.strictEqual(res.status, 200);
    const { actions } = await res.json();
    assert.deepStrictEqual(actions.map((a: { state: string }) => a.state).sort(), ["done", "overdue", "todo"]);
    const todo = actions.find((a: { id: string }) => a.id === openAction);
    assert.strictEqual(todo.due_date, "2030-03-10", "due date must stay the same calendar day");
    assert.strictEqual(todo.can_complete, true);
    assert.strictEqual((await (await qualityGet(request("/api/quality?view=actions", "GET", sOutsider))).json()).actions.length, 0);
  });
  await check("Closing a CAPA must be signed and the password is never stored", async () => {
    for (const row of (await query("SELECT id FROM quality_case_actions WHERE case_id = $1 AND completed_at IS NULL", [capa])))
      assert.strictEqual((await qualityPost(request("/api/quality", "POST", sManager, { action: "completeAction", id: row.id, note: "Finished" }))).status, 200);
    const resolve = await qualityPost(request("/api/quality", "POST", sManager, { action: "update", id: capa, status: "resolved",
      confirmedRootCause: "Bare metal edge", correctiveAction: "Fitted pads", preventiveAction: "Monthly pad check" }));
    assert.strictEqual(resolve.status, 200);
    const close = { action: "update", id: capa, status: "closed", effectiveness: "No repeats in thirty days" };
    assert.strictEqual((await qualityPost(request("/api/quality", "POST", sManager, close))).status, 400);
    assert.strictEqual((await qualityPost(request("/api/quality", "POST", sManager, { ...close, password: PASSWORD }))).status, 200);
    assert.strictEqual((await signatures(capa)).length, 1);
    const stored = JSON.stringify([
      await query("SELECT details FROM quality_case_events WHERE tenant_id = $1", [tenant]),
      await query("SELECT changes FROM audit_logs WHERE tenant_id = $1", [tenant])]);
    assert.ok(!stored.includes(PASSWORD) && !stored.includes("WrongPass"), "a password reached the history or audit log");
  });
  await check("Every complaint status has exactly one board column", () => {
    const placed = COMPLAINT_COLUMNS.flatMap((c) => c.statuses);
    assert.deepStrictEqual([...placed].sort(), Object.keys(COMPLAINT_TRANSITIONS).sort());
  });
  await check("Complaint board returns all statuses with totals and overdue flags", async () => {
    const { cases } = await (await complaintsGet(request("/api/complaints?view=board", "GET", sManager))).json();
    assert.strictEqual(cases.length, 5);
    assert.ok(cases.every((c: { status_total: number }) => c.status_total === 1));
    assert.deepStrictEqual(cases.filter((c: { overdue: boolean }) => c.overdue).map((c: { title: string }) => c.title), ["Wobbly base"]);
    assert.strictEqual((await (await complaintsGet(request("/api/complaints?view=board", "GET", sOutsider))).json()).cases.length, 0);
  });
  const record = async (id: string, sessionId: string) => recordGet(request(`/api/quality/cases/${id}`, "GET", sessionId), { params: Promise.resolve({ id }) });
  await check("Record page data: history for managers, hidden from staff, blocked across companies", async () => {
    const full = await (await record(capa, sManager)).json();
    assert.strictEqual(full.record.due_date, "2030-03-15");
    assert.strictEqual(full.actions.length, 3);
    assert.ok(full.events.some((e: { details: { signedBy?: string } }) => e.details?.signedBy === "M19 manager"));
    const staff = await record(capa, sInspector);
    assert.strictEqual(staff.status, 200);
    assert.strictEqual((await staff.json()).events, null);
    assert.strictEqual((await record(capa, sOutsider)).status, 404);
    assert.strictEqual((await record("not-an-id", sManager)).status, 400);
  });
  await check("Home lists the manager's approvals from the live API", async () => {
    const work = await (await operationsGet(request("/api/operations?view=tasks", "GET", sManager))).json();
    assert.strictEqual(homeTasks(work).filter((t) => t.section === "approvals" && t.kind === "Approval").length, 3);
  });
  await check("Home puts each task in one section by date, then by progress", () => {
    const now = new Date(2026, 11, 25, 9);
    const base = { sku: "S", order_number: "O" };
    const tasks = homeTasks({
      inspections: [{ ...base, id: "i1", inspection_number: "QC1", stage: "inline", status: "in_progress" }, { ...base, id: "i2", inspection_number: "QC2", stage: "inline", status: "draft" }],
      rework: [{ ...base, id: "r1", rework_number: "RW1", rework_status: "in_progress", target_completion_date: "2026-12-24T00:00:00.000Z" }],
      actions: [{ id: "a1", case_id: "c1", description: "Today", title: "C", due_date: "2026-12-25" }, { id: "a2", case_id: "c1", description: "Later", title: "C", due_date: "2026-12-26" }],
      stageTasks: [{ ...base, id: "s1", stage: "dispatch", planned_date: "2026-12-01", plan_id: "p1", completed: true }, { ...base, id: "s2", stage: "final", planned_date: "2026-12-30", plan_id: "p1", completed: false }],
      plans: [{ ...base, id: "p1" }, { ...base, id: "p2" }],
    }, now);
    const sections = Object.fromEntries(tasks.map((t) => [t.key, t.section]));
    assert.deepStrictEqual(sections, { "rework-r1": "overdue", "action-a1": "today", "action-a2": "next", "stage-s2": "next",
      "inspection-i1": "progress", "inspection-i2": "next", "plan-p2": "next" });
    assert.strictEqual(calendarDay("2026-12-25"), "2026-12-25");
    assert.strictEqual(calendarDay(null), null);
  });

  console.log(`\n  M19: ${passed} passed, ${failed} failed  (fixture: m19_manager_${runId}@test.internal)\n`);
  await adminPool.end().catch(() => {});
  process.exit(failed ? 1 : 0);
}
run().catch((err) => { console.error(err); process.exit(1); });
