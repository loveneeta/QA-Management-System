import assert from "node:assert";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { authenticator } from "otplib";
import { adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { encryptMfaSecret, decryptMfaSecret, verifyRecoveryCodeHash } from "../src/lib/auth/mfa";
import { rateLimiter } from "../src/lib/security/rateLimiter";
import { isRealtimeConfigured } from "../src/lib/realtime/server";

import { GET as storageGet } from "../src/app/storage/[...path]/route";
import { GET as cadGet } from "../src/app/cad/[fileName]/route";
import { POST as evidenceUpload } from "../src/app/api/qc/evidence/upload/route";
import { GET as evidenceView } from "../src/app/api/qc/evidence/[id]/view/route";
import { GET as inspectionGet } from "../src/app/api/qc/inspections/[id]/route";
import { POST as inspectionApprove } from "../src/app/api/qc/inspections/[id]/approve/route";
import { GET as amendmentGet, POST as amendmentPost } from "../src/app/api/qc/inspections/[id]/amendments/route";
import { GET as notificationsGet } from "../src/app/api/system/notifications/route";
import { GET as qualityGet } from "../src/app/api/quality/route";
import { GET as realtimeGet, POST as realtimePost } from "../src/app/api/realtime/messages/route";
import { GET as mfaGet, POST as mfaPost } from "../src/app/api/auth/mfa/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as exportPost } from "../src/app/api/reports/export/route";

// Valid 1x1 PNG buffers
const PNG_A = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_B = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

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

async function runM16Tests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 16 SECURITY HARDENING TEST SUITE");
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

  // Ensure local encryption key for MFA tests if not set in shell env
  if (!process.env.SESSION_SIGNING_KEY) {
    process.env.SESSION_SIGNING_KEY = crypto.randomBytes(32).toString("hex");
  }

  const runId = Date.now().toString().slice(-6);
  const client = await adminPool.connect();

  let tenantA = "";
  let tenantB = "";
  let inspectorId = "";
  let manager1Id = "";
  let manager2Id = "";
  let reporterId = "";
  let inspectorSess = "";
  let manager1Sess = "";
  let manager2Sess = "";
  let reporterSess = "";
  let orderId = "";
  let itemId = "";
  let productId = "";
  let inspectionId = "";
  let selfInspectionId = "";
  let evidenceId = "";

  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    const pw = await hashPassword("M16SecureTest!2026");

    tenantA = (await client.query(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M16-WM-A', 'active') RETURNING id`,
      [`M16_A_${runId}`, `M16 Tenant A ${runId}`, `m16a-${runId}.test`]
    )).rows[0].id;
    tenantB = (await client.query(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M16-WM-B', 'active') RETURNING id`,
      [`M16_B_${runId}`, `M16 Tenant B ${runId}`, `m16b-${runId}.test`]
    )).rows[0].id;

    const mkUser = async (tag: string, role: string, tenant: string) => {
      const uid = (await client.query(
        `INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
         VALUES ($1, $2, $3, 'active', false) RETURNING id`,
        [`m16_${tag}_${runId}@test.internal`, pw, `M16 ${tag}`]
      )).rows[0].id;
      await client.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, 'active')`,
        [tenant, uid, role]
      );
      return uid;
    };

    inspectorId = await mkUser("insp", "QA_INSPECTOR", tenantA);
    manager1Id = await mkUser("mgr1", "QA_MANAGER", tenantA);
    manager2Id = await mkUser("mgr2", "QA_MANAGER", tenantA);
    reporterId = await mkUser("rep", "EMPLOYEE_REPORTER", tenantA);
    const otherMgr = await mkUser("mgrb", "QA_MANAGER", tenantB);

    const catId = (await client.query(
      `INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Tables') RETURNING id`,
      [tenantA, `M16-CAT-${runId}`]
    )).rows[0].id;
    productId = (await client.query(
      `INSERT INTO products (tenant_id, sku, name, category_id) VALUES ($1, $2, '=CMD|''/C calc''!A0', $3) RETURNING id`,
      [tenantA, `M16-SKU-${runId}`, catId]
    )).rows[0].id;
    orderId = (await client.query(
      `INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'pending_inline_qc', CURRENT_DATE + 14) RETURNING id`,
      [tenantA, `M16-PO-${runId}`]
    )).rows[0].id;
    itemId = (await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 10, 'B1', 'pending_inline_qc') RETURNING id`,
      [tenantA, orderId, productId]
    )).rows[0].id;

    inspectionId = (await client.query(
      `INSERT INTO qc_inspections (tenant_id, stage, order_id, order_item_id, product_id, inspector_id, inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at)
       VALUES ($1, 'inline', $2, $3, $4, $5, $6, 'in_progress', 5, 5, 0, 0, NOW()) RETURNING id`,
      [tenantA, orderId, itemId, productId, inspectorId, `M16-INSP-${runId}`]
    )).rows[0].id;

    selfInspectionId = (await client.query(
      `INSERT INTO qc_inspections (tenant_id, stage, order_id, order_item_id, product_id, inspector_id, inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, submitted_at)
       VALUES ($1, 'inline', $2, $3, $4, $5, $6, 'submitted', 5, 5, 0, 0, NOW()) RETURNING id`,
      [tenantA, orderId, itemId, productId, manager1Id, `M16-SELF-${runId}`]
    )).rows[0].id;

    await client.query(
      `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
       VALUES ($1, $2, 1, 'DEF-M16', 'finish', 'major', '=SUM(1+1) malicious CSV test', 'rework')`,
      [tenantA, inspectionId]
    );

    await client.query("COMMIT;");

    inspectorSess = (await createSession({ userId: inspectorId, tenantId: tenantA, roleId: "QA_INSPECTOR" })).sessionId;
    manager1Sess = (await createSession({ userId: manager1Id, tenantId: tenantA, roleId: "QA_MANAGER" })).sessionId;
    manager2Sess = (await createSession({ userId: manager2Id, tenantId: tenantA, roleId: "QA_MANAGER" })).sessionId;
    reporterSess = (await createSession({ userId: reporterId, tenantId: tenantA, roleId: "EMPLOYEE_REPORTER" })).sessionId;
    const otherMgrSess = (await createSession({ userId: otherMgr, tenantId: tenantB, roleId: "QA_MANAGER" })).sessionId;

    // 1. BUG-003 Storage security
    await check("BUG-003: Unauth /storage/evidence denied (401)", async () => {
      const r = await storageGet(reqWithCookie("http://localhost:3000/storage/evidence/x/y/orig_a.jpg", "GET"), {
        params: Promise.resolve({ path: ["evidence", "x", "y", "orig_a.jpg"] }),
      });
      assert.strictEqual(r.status, 401);
    });
    await check("BUG-003: Direct /storage/evidence blocked even for QA_MANAGER (403)", async () => {
      const r = await storageGet(reqWithCookie(`http://localhost:3000/storage/evidence/${inspectionId}/${tenantA}/orig_a.jpg`, "GET", manager1Sess), {
        params: Promise.resolve({ path: ["evidence", inspectionId, tenantA, "orig_a.jpg"] }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-003: Path traversal rejected (400)", async () => {
      const r = await storageGet(reqWithCookie("http://localhost:3000/storage/drawings/../../etc/passwd", "GET", manager1Sess), {
        params: Promise.resolve({ path: ["drawings", "..", "..", "etc", "passwd"] }),
      });
      assert.strictEqual(r.status, 400);
    });
    await check("BUG-003: Cross-tenant /storage/drawings blocked (403)", async () => {
      const r = await storageGet(reqWithCookie(`http://localhost:3000/storage/drawings/${tenantB}/secret.pdf`, "GET", manager1Sess), {
        params: Promise.resolve({ path: ["drawings", tenantB, "secret.pdf"] }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-003: EMPLOYEE_REPORTER blocked from /storage/drawings (403)", async () => {
      const r = await storageGet(reqWithCookie(`http://localhost:3000/storage/drawings/${tenantA}/plan.pdf`, "GET", reporterSess), {
        params: Promise.resolve({ path: ["drawings", tenantA, "plan.pdf"] }),
      });
      assert.strictEqual(r.status, 403);
    });

    // 2. BUG-004 & BUG-005 Evidence validation
    await check("BUG-004: Spoofed ASCII JPEG payload rejected (415)", async () => {
      const fake = `data:image/jpeg;base64,${Buffer.from("NOT_A_REAL_JPEG_FILE_AT_ALL").toString("base64")}`;
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 1, originalImageBase64: fake,
      }));
      assert.strictEqual(r.status, 415);
    });
    await check("BUG-004: SVG payload rejected (415)", async () => {
      const svg = `data:image/svg+xml;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").toString("base64")}`;
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 1, originalImageBase64: svg,
      }));
      assert.strictEqual(r.status, 415);
    });
    await check("BUG-004: Simulated metadata flag rejected (400)", async () => {
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 1, originalImageBase64: PNG_A, cameraMetadata: { simulated: true },
      }));
      assert.strictEqual(r.status, 400);
    });
    await check("BUG-005: Invalid defectId fails closed (400)", async () => {
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 1, defectId: "00000000-0000-0000-0000-000000000099", originalImageBase64: PNG_A,
      }));
      assert.strictEqual(r.status, 400);
    });
    await check("BUG-004: Valid PNG stores server watermark + WebP derivative + thumbnail", async () => {
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 1, originalImageBase64: `data:image/png;base64,${PNG_A}`,
      }));
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      evidenceId = j.evidence.id;
      assert.strictEqual(j.evidence.watermark_source, "server");
      assert.strictEqual(j.evidence.mime_type, "image/png");
      assert.strictEqual(j.evidence.image_width, 1);
      assert(j.evidence.derivative_file_path.endsWith(".webp"));
      assert(j.evidence.thumbnail_file_path.endsWith(".webp"));
      assert.strictEqual(j.evidence.is_duplicate, false);
    });
    await check("BUG-004: Duplicate image flagged via SHA-256 original", async () => {
      const r = await evidenceUpload(reqWithCookie("http://localhost:3000/api/qc/evidence/upload", "POST", inspectorSess, {
        inspectionId, pieceNumber: 2, originalImageBase64: `data:image/png;base64,${PNG_A}`,
      }));
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.evidence.is_duplicate, true);
      assert.strictEqual(j.evidence.duplicate_of_evidence_id, evidenceId);
    });
    await check("BUG-014: EMPLOYEE_REPORTER blocked from viewing evidence (403)", async () => {
      const r = await evidenceView(reqWithCookie(`http://localhost:3000/api/qc/evidence/${evidenceId}/view`, "GET", reporterSess), {
        params: Promise.resolve({ id: evidenceId }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-014: QA_INSPECTOR blocked from raw original (403)", async () => {
      const r = await evidenceView(reqWithCookie(`http://localhost:3000/api/qc/evidence/${evidenceId}/view?variant=original`, "GET", inspectorSess), {
        params: Promise.resolve({ id: evidenceId }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-014: Cross-tenant evidence view denied (404)", async () => {
      const r = await evidenceView(reqWithCookie(`http://localhost:3000/api/qc/evidence/${evidenceId}/view`, "GET", otherMgrSess), {
        params: Promise.resolve({ id: evidenceId }),
      });
      assert.strictEqual(r.status, 404);
    });
    await check("BUG-014: QA_MANAGER original view succeeds (200) & records audit event", async () => {
      const r = await evidenceView(reqWithCookie(`http://localhost:3000/api/qc/evidence/${evidenceId}/view?variant=original`, "GET", manager1Sess), {
        params: Promise.resolve({ id: evidenceId }),
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.headers.get("x-content-type-options"), "nosniff");
      const aud = await adminPool.query(
        `SELECT 1 FROM audit_logs WHERE tenant_id = $1 AND action = 'EVIDENCE_ORIGINAL_VIEWED' AND entity_id = $2`,
        [tenantA, evidenceId]
      );
      assert((aud.rowCount || 0) >= 1, "EVIDENCE_ORIGINAL_VIEWED audit event expected");
    });
    await check("BUG-003: Corrupted stored evidence fails closed (500)", async () => {
      const evRow = (await adminPool.query(`SELECT watermarked_file_path FROM qc_evidence WHERE id = $1`, [evidenceId])).rows[0];
      const nestedPath = path.join(process.cwd(), "storage", "evidence", inspectionId, tenantA, path.basename(evRow.watermarked_file_path));
      const legacyPath = path.join(process.cwd(), "storage", inspectionId, tenantA, path.basename(evRow.watermarked_file_path));
      let usedPath = nestedPath;
      let originalBytes: Buffer;
      try {
        originalBytes = await fs.readFile(nestedPath);
      } catch {
        usedPath = legacyPath;
        originalBytes = await fs.readFile(legacyPath);
      }
      await fs.writeFile(usedPath, Buffer.from("CORRUPTED_BYTES"));
      try {
        const r = await evidenceView(reqWithCookie(`http://localhost:3000/api/qc/evidence/${evidenceId}/view`, "GET", manager1Sess), {
          params: Promise.resolve({ id: evidenceId }),
        });
        assert.strictEqual(r.status, 500);
      } finally {
        await fs.writeFile(usedPath, originalBytes);
      }
    });

    // Transition inspection to submitted before approval/SoD tests
    await adminPool.query(`UPDATE qc_inspections SET status = 'submitted' WHERE id = $1`, [inspectionId]);

    // 3. BUG-006 Inspection approval SoD & concurrency
    await check("BUG-006: Self-approval blocked (403)", async () => {
      const r = await inspectionApprove(reqWithCookie(`http://localhost:3000/api/qc/inspections/${selfInspectionId}/approve`, "POST", manager1Sess, { decision: "approved", password: "M16SecureTest!2026" }), {
        params: Promise.resolve({ id: selfInspectionId }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-006: Concurrent approvals produce exactly one 200 and one 409", async () => {
      const [r1, r2] = await Promise.all([
        inspectionApprove(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/approve`, "POST", manager1Sess, { decision: "approved", password: "M16SecureTest!2026" }), { params: Promise.resolve({ id: inspectionId }) }),
        inspectionApprove(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/approve`, "POST", manager2Sess, { decision: "approved", password: "M16SecureTest!2026" }), { params: Promise.resolve({ id: inspectionId }) }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepStrictEqual(statuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(statuses)}`);
    });
    await check("BUG-006: Duplicate re-approval blocked (409)", async () => {
      const r = await inspectionApprove(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/approve`, "POST", manager2Sess, { decision: "rejected", notes: "Second decision", password: "M16SecureTest!2026" }), {
        params: Promise.resolve({ id: inspectionId }),
      });
      assert.strictEqual(r.status, 409);
    });

    // 4. Inspection amendment workflow
    let amendmentId = "";
    await check("M16 Amendment: Request valid amendment captures snapshot & impact (201)", async () => {
      const r = await amendmentPost(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/amendments`, "POST", manager1Sess, {
        action: "request",
        reason: "Correction requested after secondary lab measurement verification",
        proposedChanges: { acceptedQuantity: 4, reworkQuantity: 1, rejectedQuantity: 0, notes: "One piece needs touch-up" },
      }), { params: Promise.resolve({ id: inspectionId }) });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      amendmentId = j.amendment.id;
      assert.strictEqual(j.amendment.version_number, 1);
      assert(j.amendment.original_snapshot.status === "approved");
    });
    await check("M16 Amendment: Requester cannot decide own amendment (403 SoD)", async () => {
      const r = await amendmentPost(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/amendments`, "POST", manager1Sess, {
        action: "decide", amendmentId, decision: "approved", decisionNotes: "Self approve attempt", password: "M16SecureTest!2026",
      }), { params: Promise.resolve({ id: inspectionId }) });
      assert.strictEqual(r.status, 403);
    });
    await check("M16 Amendment: Independent manager approves; original stays immutable (200)", async () => {
      const r = await amendmentPost(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/amendments`, "POST", manager2Sess, {
        action: "decide", amendmentId, decision: "approved", decisionNotes: "Verified by independent QA manager", password: "M16SecureTest!2026",
      }), { params: Promise.resolve({ id: inspectionId }) });
      assert.strictEqual(r.status, 200);
      const origRow = (await adminPool.query(`SELECT accepted_quantity, status FROM qc_inspections WHERE id = $1`, [inspectionId])).rows[0];
      assert.strictEqual(origRow.accepted_quantity, 5, "Original inspection row must remain immutable");
      assert.strictEqual(origRow.status, "approved");
    });
    await check("M16 Amendment: History GET returns decided version (200)", async () => {
      const r = await amendmentGet(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}/amendments`, "GET", manager1Sess), {
        params: Promise.resolve({ id: inspectionId }),
      });
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.amendments.length, 1);
      assert.strictEqual(j.amendments[0].status, "approved");
    });
    await check("M16 Amendment: DB trigger blocks mutation of decided amendment", async () => {
      let blocked = false;
      try {
        await adminPool.query(`UPDATE qc_inspection_amendments SET reason = 'tampered' WHERE id = $1`, [amendmentId]);
      } catch {
        blocked = true;
      }
      assert.strictEqual(blocked, true, "DB trigger must block modifying decided amendment");
    });

    // 5. BUG-007 RBAC checks & BUG-011 Realtime & BUG-013 Quality 401
    await check("BUG-007: EMPLOYEE_REPORTER blocked from GET /api/qc/inspections/[id] (403)", async () => {
      const r = await inspectionGet(reqWithCookie(`http://localhost:3000/api/qc/inspections/${inspectionId}`, "GET", reporterSess), {
        params: Promise.resolve({ id: inspectionId }),
      });
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-007: EMPLOYEE_REPORTER blocked from GET /api/system/notifications (403)", async () => {
      const r = await notificationsGet(reqWithCookie("http://localhost:3000/api/system/notifications", "GET", reporterSess));
      assert.strictEqual(r.status, 403);
    });
    await check("BUG-013: Unauthenticated GET /api/quality returns 401", async () => {
      const r = await qualityGet(reqWithCookie("http://localhost:3000/api/quality?kind=complaint", "GET"));
      assert.strictEqual(r.status, 401);
    });
    await check("BUG-011: Unauthenticated realtime GET/POST returns 401", async () => {
      const g = await realtimeGet(reqWithCookie("http://localhost:3000/api/realtime/messages", "GET"));
      const p = await realtimePost(reqWithCookie("http://localhost:3000/api/realtime/messages", "POST", undefined, { content: "hi" }));
      assert.strictEqual(g.status, 401);
      assert.strictEqual(p.status, 401);
    });
    await check("BUG-011: Missing NEON_REALTIME_SECRET fails closed (503)", async () => {
      const saved = process.env.NEON_REALTIME_SECRET;
      delete process.env.NEON_REALTIME_SECRET;
      try {
        assert.strictEqual(isRealtimeConfigured(), false);
        const g = await realtimeGet(reqWithCookie("http://localhost:3000/api/realtime/messages", "GET", manager1Sess));
        assert.strictEqual(g.status, 503);
      } finally {
        if (saved !== undefined) process.env.NEON_REALTIME_SECRET = saved;
      }
    });

    // 6. BUG-008 Distributed PG rate limiter
    await check("BUG-008: Concurrent PG rateLimiter enforces exact limit atomically", async () => {
      const key = `m16_conc_${runId}`;
      await rateLimiter.reset(key);
      const results = await Promise.all(
        Array.from({ length: 10 }, () => rateLimiter.check(key, { windowMs: 60000, max: 5 }))
      );
      const allowed = results.filter((r) => r.allowed).length;
      assert.strictEqual(allowed, 5, `Expected exactly 5 allowed, got ${allowed}`);
      await rateLimiter.reset(key);
    });

    // 7. SEC-012 MFA enrollment, encrypted storage, single-use recovery code login
    await check("SEC-012: MFA encrypt/decrypt round-trip uses enc:v1 prefix", () => {
      const secret = "JBSWY3DPEHPK3PXP";
      const enc = encryptMfaSecret(secret);
      assert(enc.startsWith("enc:v1:"));
      assert(!enc.includes(secret));
      assert.strictEqual(decryptMfaSecret(enc), secret);
    });
    let recoveryCodes: string[] = [];
    await check("SEC-012: Full MFA setup -> verify -> encrypted secret -> single-use recovery login", async () => {
      const setupRes = await mfaPost(reqWithCookie("http://localhost:3000/api/auth/mfa", "POST", inspectorSess, { action: "setup" }));
      assert.strictEqual(setupRes.status, 200);
      const { manualKey, qrCodeDataUrl } = await setupRes.json();
      assert(qrCodeDataUrl.startsWith("data:image/png;base64,"));

      const statusBefore = await (await mfaGet(reqWithCookie("http://localhost:3000/api/auth/mfa", "GET", inspectorSess))).json();
      assert.strictEqual(statusBefore.mfaEnabled, false);
      assert.strictEqual("mfa_secret" in statusBefore, false);

      const totpCode = authenticator.generate(manualKey);
      const verifyRes = await mfaPost(reqWithCookie("http://localhost:3000/api/auth/mfa", "POST", inspectorSess, { action: "verify", code: totpCode }));
      assert.strictEqual(verifyRes.status, 200);
      const vj = await verifyRes.json();
      assert.strictEqual(vj.mfaEnabled, true);
      recoveryCodes = vj.recoveryCodes;
      assert.strictEqual(recoveryCodes.length, 10);

      // Verify secret stored encrypted in DB
      const dbUser = (await adminPool.query(`SELECT mfa_secret FROM users WHERE id = $1`, [inspectorId])).rows[0];
      assert(dbUser.mfa_secret.startsWith("enc:v1:"));

      // Verify login demands MFA when omitted
      const noMfa = await loginPost(reqWithCookie("http://localhost:3000/api/auth/login", "POST", undefined, {
        email: `m16_insp_${runId}@test.internal`, password: "M16SecureTest!2026",
      }));
      assert.strictEqual((await noMfa.json()).mfaRequired, true);

      // Recovery code works once
      const rcLogin1 = await loginPost(reqWithCookie("http://localhost:3000/api/auth/login", "POST", undefined, {
        email: `m16_insp_${runId}@test.internal`, password: "M16SecureTest!2026", recoveryCode: recoveryCodes[0],
      }));
      assert.strictEqual(rcLogin1.status, 200);

      // Same recovery code rejected second time
      const rcLogin2 = await loginPost(reqWithCookie("http://localhost:3000/api/auth/login", "POST", undefined, {
        email: `m16_insp_${runId}@test.internal`, password: "M16SecureTest!2026", recoveryCode: recoveryCodes[0],
      }));
      assert.strictEqual(rcLogin2.status, 401);
    });

    // 8. BUG-009 Report Export (reportType + CSV formula escaping)
    await check("BUG-009: Export defects respects reportType & neutralizes CSV formula injection", async () => {
      const r = await exportPost(reqWithCookie("http://localhost:3000/api/reports/export", "POST", manager1Sess, {
        format: "csv", reportType: "defects",
      }));
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert(j.content.includes("Defect Code"), "Expected defects header");
      assert(j.content.includes("'=SUM(1+1)"), "Expected formula injection prefix quote");
    });
    await check("BUG-009: Export kpi_summary returns stage summary headers", async () => {
      const r = await exportPost(reqWithCookie("http://localhost:3000/api/reports/export", "POST", manager1Sess, {
        format: "csv", reportType: "kpi_summary",
      }));
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert(j.content.includes("Total Inspections"), "Expected KPI summary header");
    });

    // 9. BUG-012 CAD endpoint returns 404 (no synthetic fallback PDF)
    await check("BUG-012: Missing CAD file returns 404 instead of fabricated PDF", async () => {
      const r = await cadGet(reqWithCookie("http://localhost:3000/cad/nonexistent-blueprint.pdf", "GET", manager1Sess), {
        params: Promise.resolve({ fileName: "nonexistent-blueprint.pdf" }),
      });
      assert.strictEqual(r.status, 404);
    });

    // Verify helper unused warning suppression
    assert.strictEqual(verifyRecoveryCodeHash("BAD", "00"), false);
    assert(PNG_B.length > 0);
  } finally {
    client.release();
    await adminPool.end();
  }

  console.log("\n=========================================================================");
  console.log(`  M16 TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log("=========================================================================\n");
  if (failed > 0) process.exit(1);
}

runM16Tests().catch((err) => {
  console.error("M16 fatal error:", err);
  process.exit(1);
});
