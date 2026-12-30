import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { LocalStorageProvider } from "../src/lib/storage";

import { GET as opsGet, POST as opsPost } from "../src/app/api/operations/route";
import { GET as checklistTplGet, POST as checklistTplPost } from "../src/app/api/qc/checklist-templates/route";
import { GET as checklistsGet } from "../src/app/api/qc/checklists/route";
import { GET as reworkListGet, POST as reworkPost } from "../src/app/api/qc/rework/route";
import { GET as reworkDetailGet, PATCH as reworkPatch } from "../src/app/api/qc/rework/[id]/route";
import { GET as evidenceListGet } from "../src/app/api/qc/evidence/route";
import { GET as notificationsGet } from "../src/app/api/system/notifications/route";
import { PATCH as inspectionPatch } from "../src/app/api/qc/inspections/[id]/route";
import { POST as inspectionApprove } from "../src/app/api/qc/inspections/[id]/approve/route";
import { POST as dispositionPost } from "../src/app/api/qc/rejections/[id]/disposition/route";
import { POST as exportPost } from "../src/app/api/reports/export/route";
import { GET as clearanceDetailGet } from "../src/app/api/dispatch/clearances/[id]/route";
import { GET as shipmentsGet } from "../src/app/api/dispatch/shipments/route";
import { POST as mfaPost } from "../src/app/api/auth/mfa/route";
import { POST as usersPost } from "../src/app/api/users/route";

function reqWithCookie(url: string, method: string, sessionId?: string, body?: unknown): NextRequest {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Origin: "http://localhost:3000",
    Host: "localhost:3000",
  };
  if (sessionId) headers["Cookie"] = `${SESSION_COOKIE_NAME}=${sessionId}`;
  return new NextRequest(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function runM17Tests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — M17 OPERATIONS, CHECKLISTS, COSTS & ROLE SUITE");
  console.log("=========================================================================\n");

  let passed = 0;
  let failed = 0;

  async function check(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`);
      failed++;
    }
  }

  const runId = Date.now().toString().slice(-6);
  const client = await adminPool.connect();

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const pw = await hashPassword("M17TestPass!2026");

    const tenantA = (await client.query(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M17-WM-A', 'active') RETURNING id`,
      [`M17_A_${runId}`, `M17 Tenant A ${runId}`, `m17a-${runId}.test`]
    )).rows[0].id;
    const tenantB = (await client.query(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M17-WM-B', 'active') RETURNING id`,
      [`M17_B_${runId}`, `M17 Tenant B ${runId}`, `m17b-${runId}.test`]
    )).rows[0].id;

    const mkUser = async (tag: string, role: string, tenant: string) => {
      const uid = (await client.query(
        `INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
         VALUES ($1, $2, $3, 'active', false) RETURNING id`,
        [`m17_${tag}_${runId}@test.internal`, pw, `M17 ${tag}`]
      )).rows[0].id;
      await client.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`,
        [tenant, uid, role]
      );
      return uid;
    };

    const insp1 = await mkUser("insp1", "QA_INSPECTOR", tenantA);
    const insp2 = await mkUser("insp2", "QA_INSPECTOR", tenantA);
    const sup = await mkUser("sup", "PRODUCTION_SUPERVISOR", tenantA);
    const mgr = await mkUser("mgr", "QA_MANAGER", tenantA);
    const adminA = await mkUser("admina", "COMPANY_ADMIN", tenantA);
    const rep = await mkUser("rep", "EMPLOYEE_REPORTER", tenantA);
    const superAdmin = await mkUser("super", "PLATFORM_SUPER_ADMIN", tenantA);
    const mgrB = await mkUser("mgrb", "QA_MANAGER", tenantB);

    const floor1 = (await client.query(
      `INSERT INTO factory_floors (tenant_id, code, name, status) VALUES ($1, $2, 'Floor 1', 'active') RETURNING id`,
      [tenantA, `FL1-${runId}`]
    )).rows[0].id;
    const floor2 = (await client.query(
      `INSERT INTO factory_floors (tenant_id, code, name, status) VALUES ($1, $2, 'Floor 2', 'active') RETURNING id`,
      [tenantA, `FL2-${runId}`]
    )).rows[0].id;
    await client.query(
      `INSERT INTO user_floor_assignments (tenant_id, user_id, floor_id) VALUES ($1, $2, $3)`,
      [tenantA, sup, floor1]
    );

    const catA = (await client.query(
      `INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Tables') RETURNING id`,
      [tenantA, `CAT-${runId}`]
    )).rows[0].id;
    const prodA = (await client.query(
      `INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, $3, 'Oak Table', 'active') RETURNING id`,
      [tenantA, catA, `SKU-M17-${runId}`]
    )).rows[0].id;
    const orderA = (await client.query(
      `INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'in_production', CURRENT_DATE + 14) RETURNING id`,
      [tenantA, `ORD-M17-${runId}`]
    )).rows[0].id;
    const itemA = (await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status)
       VALUES ($1, $2, $3, 10, 'in_production') RETURNING id`,
      [tenantA, orderA, prodA]
    )).rows[0].id;

    // Inspection 1 (assigned to insp1 on floor1, submitted with 3 rework qty, no defects -> fallback RW qty 3)
    const inspId1 = (await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, stage, order_id, order_item_id, product_id, inspector_id, floor_id,
         inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at
       ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, $7, 'submitted', 5, 2, 3, 0, NOW()) RETURNING id`,
      [tenantA, orderA, itemA, prodA, insp1, floor1, `QC-M17-1-${runId}`]
    )).rows[0].id;

    // Inspection 2 (assigned to insp2 on floor2, in_progress with out-of-tolerance measurement item)
    const inspId2 = (await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, stage, order_id, order_item_id, product_id, inspector_id, floor_id,
         inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
       ) VALUES ($1, 'inline', $2, $3, $4, $5, $6, $7, 'in_progress', 5, 0, 0, 0) RETURNING id`,
      [tenantA, orderA, itemA, prodA, insp2, floor2, `QC-M17-2-${runId}`]
    )).rows[0].id;

    const measItemId = (await client.query(
      `INSERT INTO qc_inspection_items (
         tenant_id, inspection_id, piece_number, item_name, item_type, result, measured_value, nominal_value, tolerance_mm, unit
       ) VALUES ($1, $2, 1, 'Length', 'measurement', 'fail', 105, 100, 2, 'mm') RETURNING id`,
      [tenantA, inspId2]
    )).rows[0].id;

    // Defect on insp2 (submitted status? Use a third submitted inspection for insp2 so history test sees it)
    const inspId3 = (await client.query(
      `INSERT INTO qc_inspections (
         tenant_id, stage, order_id, order_item_id, product_id, inspector_id, floor_id,
         inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at
       ) VALUES ($1, 'midline', $2, $3, $4, $5, $6, $7, 'submitted', 4, 3, 1, 0, NOW()) RETURNING id`,
      [tenantA, orderA, itemA, prodA, insp2, floor2, `QC-M17-3-${runId}`]
    )).rows[0].id;
    await client.query(
      `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
       VALUES ($1, $2, 1, 'SCRATCH_01', 'surface', 'major', 'Insp2 secret defect', 'rework')`,
      [tenantA, inspId3]
    );

    const rejId = (await client.query(
      `INSERT INTO qc_rejections (
         tenant_id, rejection_number, inspection_id, order_id, order_item_id, product_id,
         quantity, reason, severity, disposition_status
       ) VALUES ($1, $2, $3, $4, $5, $6, 1, 'Broken leg', 'critical', 'pending_disposition') RETURNING id`,
      [tenantA, `REJ-M17-${runId}`, inspId1, orderA, itemA, prodA]
    )).rows[0].id;

    await client.query("COMMIT;");

    const sInsp1 = (await createSession({ userId: insp1, tenantId: tenantA, roleId: "QA_INSPECTOR" })).sessionId;
    const sInsp2 = (await createSession({ userId: insp2, tenantId: tenantA, roleId: "QA_INSPECTOR" })).sessionId;
    const sSup = (await createSession({ userId: sup, tenantId: tenantA, roleId: "PRODUCTION_SUPERVISOR" })).sessionId;
    const sMgr = (await createSession({ userId: mgr, tenantId: tenantA, roleId: "QA_MANAGER" })).sessionId;
    const sAdminA = (await createSession({ userId: adminA, tenantId: tenantA, roleId: "COMPANY_ADMIN" })).sessionId;
    const sRep = (await createSession({ userId: rep, tenantId: tenantA, roleId: "EMPLOYEE_REPORTER" })).sessionId;
    const sMgrB = (await createSession({ userId: mgrB, tenantId: tenantB, roleId: "QA_MANAGER" })).sessionId;

    // 1. Checklist template workflows & role/tenant isolation
    await check("Unauthenticated GET /api/qc/checklist-templates returns 401", async () => {
      const res = await checklistTplGet(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "GET"));
      assert.strictEqual(res.status, 401);
    });
    await check("Inspector & Supervisor denied POST/GET checklist templates (403)", async () => {
      const r1 = await checklistTplGet(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "GET", sInsp1));
      const r2 = await checklistTplGet(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "GET", sSup));
      assert.strictEqual(r1.status, 403);
      assert.strictEqual(r2.status, 403);
    });
    await check("QA Manager creates checklist baseline v1 and product override v1, then v2", async () => {
      const base = await checklistTplPost(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "POST", sMgr, {
        categoryId: catA,
        stage: "inline",
        reference: "SOP-M17-v1",
        items: [{ name: "Surface finish", type: "checklist" }],
      }));
      assert.strictEqual(base.status, 201);
      assert.strictEqual((await base.json()).version, 1);

      const ov1 = await checklistTplPost(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "POST", sMgr, {
        categoryId: catA,
        productId: prodA,
        stage: "inline",
        reference: "SOP-PROD-v1",
        items: [{ name: "Edge radius", type: "measurement", unit: "mm", nominal: 5, tolerance: 0.5 }],
      }));
      assert.strictEqual(ov1.status, 201);
      assert.strictEqual((await ov1.json()).version, 1);

      const ov2 = await checklistTplPost(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "POST", sMgr, {
        categoryId: catA,
        productId: prodA,
        stage: "inline",
        reference: "SOP-PROD-v2",
        items: [{ name: "Edge radius", type: "measurement", unit: "mm", nominal: 5, tolerance: 0.25 }],
      }));
      assert.strictEqual(ov2.status, 201);
      assert.strictEqual((await ov2.json()).version, 2);
    });
    await check("Tenant B QA Manager cannot use Tenant A categoryId (404) or see Tenant A versions", async () => {
      const post = await checklistTplPost(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "POST", sMgrB, {
        categoryId: catA,
        stage: "inline",
        reference: "CROSS-TENANT",
        items: [{ name: "Hack check", type: "checklist" }],
      }));
      assert.strictEqual(post.status, 404);
      const get = await checklistTplGet(reqWithCookie("http://localhost:3000/api/qc/checklist-templates", "GET", sMgrB));
      assert.strictEqual(get.status, 200);
      assert.strictEqual((await get.json()).versions.length, 0);
    });

    // 2. Operations views, LIKE escaping, history scoping & costs
    await check("Operations unauthenticated returns 401; reporter denied trace/metrics (403)", async () => {
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=tasks", "GET"))).status, 401);
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=tasks", "GET", sRep))).status, 200);
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=trace&q=ORD", "GET", sRep))).status, 403);
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=metrics", "GET", sRep))).status, 403);
    });
    await check("Inspector & Supervisor denied suppliers/metrics (403); QA Manager allowed (200)", async () => {
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=suppliers", "GET", sInsp1))).status, 403);
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=metrics", "GET", sSup))).status, 403);
      assert.strictEqual((await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=metrics", "GET", sMgr))).status, 200);
    });
    await check("Operations history scopes defects to assigned inspections for inspectors", async () => {
      const rInsp1 = await opsGet(reqWithCookie(`http://localhost:3000/api/operations?view=history&q=SKU-M17-${runId}`, "GET", sInsp1));
      assert.strictEqual(rInsp1.status, 200);
      assert.strictEqual((await rInsp1.json()).history.length, 0, "insp1 must not see insp2 defect history");

      const rInsp2 = await opsGet(reqWithCookie(`http://localhost:3000/api/operations?view=history&q=SKU-M17-${runId}`, "GET", sInsp2));
      assert.strictEqual(rInsp2.status, 200);
      assert.strictEqual((await rInsp2.json()).history.length, 1, "insp2 must see own defect history");

      const rMgr = await opsGet(reqWithCookie(`http://localhost:3000/api/operations?view=history&q=SKU-M17-${runId}`, "GET", sMgr));
      assert.strictEqual((await rMgr.json()).history.length, 1);
    });
    await check("Operations trace escapes SQL LIKE wildcards (%)", async () => {
      const res = await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=trace&q=%25", "GET", sMgr));
      assert.strictEqual(res.status, 200);
      assert.strictEqual((await res.json()).lines.length, 0);
    });
    await check("Quality cost validation, role checks, tenant isolation, and metrics aggregation", async () => {
      const badAmt = await opsPost(reqWithCookie("http://localhost:3000/api/operations", "POST", sMgr, {
        inspectionId: inspId1, kind: "rework", amount: -10, currency: "INR", note: "Invalid negative",
      }));
      assert.strictEqual(badAmt.status, 400);

      const supDenied = await opsPost(reqWithCookie("http://localhost:3000/api/operations", "POST", sSup, {
        inspectionId: inspId1, kind: "rework", amount: 100, currency: "INR", note: "Supervisor blocked",
      }));
      assert.strictEqual(supDenied.status, 403);

      const otherInsp = await opsPost(reqWithCookie("http://localhost:3000/api/operations", "POST", sInsp1, {
        inspectionId: inspId2, kind: "rework", amount: 100, currency: "INR", note: "Not assigned to insp1",
      }));
      assert.strictEqual(otherInsp.status, 404);

      const crossTenant = await opsPost(reqWithCookie("http://localhost:3000/api/operations", "POST", sMgrB, {
        inspectionId: inspId1, kind: "scrap", amount: 500, currency: "USD", note: "Cross tenant blocked",
      }));
      assert.strictEqual(crossTenant.status, 404);

      const ownOk = await opsPost(reqWithCookie("http://localhost:3000/api/operations", "POST", sInsp2, {
        inspectionId: inspId2, kind: "rework", amount: 250.5, currency: "INR", note: "Sanding rework",
      }));
      assert.strictEqual(ownOk.status, 201);

      const metricsRes = await opsGet(reqWithCookie("http://localhost:3000/api/operations?view=metrics", "GET", sMgr));
      const metricsBody = await metricsRes.json();
      assert(metricsBody.costs.some((c: { kind: string; currency: string; amount: string }) =>
        c.kind === "rework" && c.currency === "INR" && Number(c.amount) >= 250.5
      ));
    });

    // 3. Bug fix regression assertions
    await check("PATCH /api/qc/inspections/[id] preserves tolerance auto-fail when measuredValue is omitted", async () => {
      const res = await inspectionPatch(
        reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspId2}`, "PATCH", sInsp2, {
          items: [{ id: measItemId, result: "pass", reviewed: true }],
        }),
        { params: Promise.resolve({ id: inspId2 }) }
      );
      assert.strictEqual(res.status, 200);
      const row = (await adminPool.query("SELECT result FROM qc_inspection_items WHERE id = $1", [measItemId])).rows[0];
      assert.strictEqual(row.result, "fail", "Out-of-tolerance measurement must stay fail");
    });

    await check("QA approval denies inspector/supervisor, allows QA Manager, creates fallback RW with actual qty", async () => {
      const rInsp = await inspectionApprove(
        reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspId1}/approve`, "POST", sInsp1, { decision: "rework_required" }),
        { params: Promise.resolve({ id: inspId1 }) }
      );
      assert.strictEqual(rInsp.status, 403);

      const rSup = await inspectionApprove(
        reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspId1}/approve`, "POST", sSup, { decision: "rework_required" }),
        { params: Promise.resolve({ id: inspId1 }) }
      );
      assert.strictEqual(rSup.status, 403);

      const rMgr = await inspectionApprove(
        reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspId1}/approve`, "POST", sMgr, { decision: "rework_required", notes: "Fix 3 pcs", password: "M17TestPass!2026" }),
        { params: Promise.resolve({ id: inspId1 }) }
      );
      assert.strictEqual(rMgr.status, 200);
      const body = await rMgr.json();
      assert.strictEqual(body.createdReworkIds.length, 1);
      const rw = (await adminPool.query("SELECT affected_quantity, rework_status FROM rework_orders WHERE id = $1", [body.createdReworkIds[0]])).rows[0];
      assert.strictEqual(Number(rw.affected_quantity), 3);
      assert.strictEqual(rw.rework_status, "open");

      // Open rework order now shows in notifications for QA Manager
      const notifRes = await notificationsGet(reqWithCookie("http://localhost:3000/api/system/notifications", "GET", sMgr));
      assert.strictEqual(notifRes.status, 200);
      const notifBody = await notifRes.json();
      assert(notifBody.activeRework.some((r: { id: string }) => r.id === body.createdReworkIds[0]));
    });

    await check("Rework GET/POST/PATCH enforce RBAC, UUID validation, and FK checks", async () => {
      assert.strictEqual((await reworkListGet(reqWithCookie("http://localhost:3000/api/qc/rework", "GET", sRep))).status, 403);
      assert.strictEqual((await reworkListGet(reqWithCookie("http://localhost:3000/api/qc/rework?orderId=not-a-uuid", "GET", sMgr))).status, 400);
      assert.strictEqual((await reworkDetailGet(reqWithCookie("http://localhost:3000/api/qc/rework/bad-id", "GET", sMgr), { params: Promise.resolve({ id: "bad-id" }) })).status, 400);
      assert.strictEqual((await reworkDetailGet(reqWithCookie(`http://localhost:3000/api/qc/rework/${crypto.randomUUID()}`, "GET", sRep), { params: Promise.resolve({ id: crypto.randomUUID() }) })).status, 403);

      const badFk = await reworkPost(reqWithCookie("http://localhost:3000/api/qc/rework", "POST", sMgr, {
        originalInspectionId: inspId1,
        orderId: orderA,
        orderItemId: itemA,
        productId: prodA,
        defectCategory: "surface",
        defectDescription: "Cross-tenant dept check",
        departmentId: crypto.randomUUID(),
      }));
      assert.strictEqual(badFk.status, 400);

      const missingPatch = await reworkPatch(
        reqWithCookie(`http://localhost:3000/api/qc/rework/${crypto.randomUUID()}`, "PATCH", sMgr, { status: "in_progress" }),
        { params: Promise.resolve({ id: crypto.randomUUID() }) }
      );
      assert.strictEqual(missingPatch.status, 404);
    });

    await check("Checklists GET, Evidence GET, Clearances GET, Shipments GET validate RBAC & UUIDs", async () => {
      assert.strictEqual((await checklistsGet(reqWithCookie("http://localhost:3000/api/qc/checklists", "GET", sRep))).status, 403);
      assert.strictEqual((await checklistsGet(reqWithCookie("http://localhost:3000/api/qc/checklists?categoryId=bad", "GET", sMgr))).status, 400);
      assert.strictEqual((await evidenceListGet(reqWithCookie("http://localhost:3000/api/qc/evidence?inspectionId=bad", "GET", sMgr))).status, 400);
      assert.strictEqual((await evidenceListGet(reqWithCookie(`http://localhost:3000/api/qc/evidence?inspectionId=${inspId1}&pieceNumber=abc`, "GET", sMgr))).status, 400);
      assert.strictEqual((await clearanceDetailGet(reqWithCookie("http://localhost:3000/api/dispatch/clearances/bad", "GET", sMgr), { params: Promise.resolve({ id: "bad" }) })).status, 400);
      assert.strictEqual((await shipmentsGet(reqWithCookie("http://localhost:3000/api/dispatch/shipments?clearanceId=bad", "GET", sMgr))).status, 400);
    });

    await check("Rejection disposition returns 400/404 and blocks duplicate overwrite (409)", async () => {
      assert.strictEqual((await dispositionPost(reqWithCookie("http://localhost:3000/api/qc/rejections/bad/disposition", "POST", sMgr, {
        dispositionStatus: "scrap", dispositionNotes: "x",
      }), { params: Promise.resolve({ id: "bad" }) })).status, 400);

      assert.strictEqual((await dispositionPost(reqWithCookie(`http://localhost:3000/api/qc/rejections/${crypto.randomUUID()}/disposition`, "POST", sMgr, {
        dispositionStatus: "scrap", dispositionNotes: "missing",
      }), { params: Promise.resolve({ id: crypto.randomUUID() }) })).status, 404);

      const first = await dispositionPost(reqWithCookie(`http://localhost:3000/api/qc/rejections/${rejId}/disposition`, "POST", sMgr, {
        dispositionStatus: "scrap", dispositionNotes: "Confirmed scrap",
      }), { params: Promise.resolve({ id: rejId }) });
      assert.strictEqual(first.status, 200);

      const second = await dispositionPost(reqWithCookie(`http://localhost:3000/api/qc/rejections/${rejId}/disposition`, "POST", sMgr, {
        dispositionStatus: "downgrade", dispositionNotes: "Try overwrite",
      }), { params: Promise.resolve({ id: rejId }) });
      assert.strictEqual(second.status, 409);
    });

    await check("COMPANY_ADMIN cannot reset PLATFORM_SUPER_ADMIN MFA or re-attach super admin user", async () => {
      const mfaReset = await mfaPost(reqWithCookie("http://localhost:3000/api/auth/mfa", "POST", sAdminA, {
        action: "admin_reset", targetUserId: superAdmin, reason: "Unauthorized attempt",
      }));
      assert.strictEqual(mfaReset.status, 403);

      const attachRes = await usersPost(reqWithCookie("http://localhost:3000/api/users", "POST", sAdminA, {
        email: `m17_super_${runId}@test.internal`,
        fullName: "Super Admin",
        roleId: "EMPLOYEE_REPORTER",
        initialPassword: "IgnoredPassword!123",
      }));
      assert.strictEqual(attachRes.status, 403);
    });

    await check("Reports export rejects invalid date filter with 400", async () => {
      const res = await exportPost(reqWithCookie("http://localhost:3000/api/reports/export", "POST", sMgr, {
        format: "csv", reportType: "inspections", from: "not-a-date",
      }));
      assert.strictEqual(res.status, 400);
    });

    await check("LocalStorageProvider preserves nested subfolder and reads legacy flat path", async () => {
      const tmpRoot = path.join(process.cwd(), "storage", `_m17_tmp_${runId}`);
      const provider = new LocalStorageProvider(tmpRoot);
      const nestedSub = `evidence/${crypto.randomUUID()}`;
      const buf = Buffer.from("nested-ok");
      const saved = await provider.saveFile({
        tenantId: tenantA, subfolder: nestedSub, fileName: "a.bin", buffer: buf, mimeType: "application/octet-stream",
      });
      assert(saved.fileUrl.includes(`/storage/${nestedSub}/${tenantA}/a.bin`));
      assert.deepStrictEqual((await provider.getFile({ tenantId: tenantA, subfolder: nestedSub, fileName: "a.bin" }))?.buffer, buf);

      // Simulate legacy flat directory
      const legacyId = crypto.randomUUID();
      const legacyDir = path.join(tmpRoot, legacyId, tenantA);
      await fs.mkdir(legacyDir, { recursive: true });
      await fs.writeFile(path.join(legacyDir, "legacy.bin"), buf);
      assert.deepStrictEqual((await provider.getFile({ tenantId: tenantA, subfolder: `evidence/${legacyId}`, fileName: "legacy.bin" }))?.buffer, buf);
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });

    console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exit(1);
  } finally {
    client.release();
    await adminPool.end();
  }
}

runM17Tests().catch((err) => {
  console.error("M17 test suite crashed:", err);
  process.exit(1);
});
