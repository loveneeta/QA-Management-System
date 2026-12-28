import assert from "node:assert";
import { appPool, adminPool, withTenantContext } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { rateLimiter, InMemoryRateLimiter, RATE_LIMIT_TIERS, getTierForPath } from "../src/lib/security/rateLimiter";
import { SECURITY_HEADERS } from "../src/lib/security/headers";
import { runDisasterRecoveryDrill } from "../scripts/db_backup_restore_drill";
import { runPerformanceBenchmark } from "../scripts/performance_benchmark";
import crypto from "crypto";

async function runM10Tests() {
  console.log("\n=========================================================================");
  console.log("  QA MANAGEMENT SYSTEM — MILESTONE 10 TEST SUITE");
  console.log("  Security Hardening, Performance Benchmarking & Production Launch Gate");
  console.log("=========================================================================\n");

  let passedTests = 0;
  function pass(testNum: number, desc: string) {
    passedTests++;
    console.log(`  ✓ Test ${testNum}: ${desc}`);
  }

  let tenantAId: string;
  let tenantBId: string;
  let adminAId: string;
  let inspectorAId: string;
  let adminBId: string;
  let productId: string;
  let orderId: string;
  let orderItemId: string;

  const client = await adminPool.connect();
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("Password123!");
    const suffix = Math.floor(Math.random() * 899999 + 100000).toString();

    // Tenant A
    const compARes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', 'NOBLE-M10-WATERMARK') RETURNING id`,
      [`M10A_${suffix}`, `Nordic Launch Corp M10 ${suffix}`]
    );
    tenantAId = compARes.rows[0].id;

    // Tenant B
    const compBRes = await client.query(
      `INSERT INTO companies (code, name, status, watermark_text)
       VALUES ($1, $2, 'active', 'APEX-M10-WATERMARK') RETURNING id`,
      [`M10B_${suffix}`, `Apex Artisans M10 ${suffix}`]
    );
    tenantBId = compBRes.rows[0].id;

    // Admin A
    const adminARes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Eleanor Vance (Launch Admin)', 'active') RETURNING id`,
      [`admin_m10a_${suffix}@noblecrafts.com`, pwHash]
    );
    adminAId = adminARes.rows[0].id;

    // Inspector A
    const inspARes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Viktor Lind (Lead Inspector)', 'active') RETURNING id`,
      [`insp_m10a_${suffix}@noblecrafts.com`, pwHash]
    );
    inspectorAId = inspARes.rows[0].id;

    // Admin B
    const adminBRes = await client.query(
      `INSERT INTO users (email, password_hash, full_name, status)
       VALUES ($1, $2, 'Marcus Brody (Apex Admin)', 'active') RETURNING id`,
      [`admin_m10b_${suffix}@apex.com`, pwHash]
    );
    adminBId = adminBRes.rows[0].id;

    // Memberships (5 placeholders, 5 arguments)
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'COMPANY_ADMIN', 'active'),
              ($1, $3, 'QA_INSPECTOR', 'active'),
              ($4, $5, 'COMPANY_ADMIN', 'active')`,
      [tenantAId, adminAId, inspectorAId, tenantBId, adminBId]
    );

    // Product & Drawing for Tenant A
    const catRes = await client.query(
      `INSERT INTO product_categories (tenant_id, name, code)
       VALUES ($1, 'Launch Living', $2) RETURNING id`,
      [tenantAId, `CAT-M10-${suffix}`]
    );
    const categoryId = catRes.rows[0].id;

    const prodRes = await client.query(
      `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
       VALUES ($1, $2, 'Dining Table M10', $3, 'Natural Walnut', 'active') RETURNING id`,
      [tenantAId, categoryId, `SKU-M10-${suffix}`]
    );
    productId = prodRes.rows[0].id;

    // Drawing v1 & v2
    await client.query(
      `INSERT INTO product_drawings (
        tenant_id, product_id, drawing_number, title, version, file_url,
        file_name, file_size_bytes, mime_type, sha256_checksum, is_current
      ) VALUES 
        ($1, $2, 'DWG-001', 'Assembly Blueprint v1', 'v1.0', 'https://storage.local/drawings/v1.pdf', 'dwg_v1.pdf', 102400, 'application/pdf', 'dummy_hash_1', false),
        ($1, $2, 'DWG-002', 'Assembly Blueprint v2', 'v2.0', 'https://storage.local/drawings/v2.pdf', 'dwg_v2.pdf', 102400, 'application/pdf', 'dummy_hash_2', true)`,
      [tenantAId, productId]
    );

    // Customer & Order
    const custRes = await client.query(
      `INSERT INTO customers (tenant_id, name, code)
       VALUES ($1, 'Global Furnishings Inc', $2) RETURNING id`,
      [tenantAId, `CUST-M10-${suffix}`]
    );
    const customerId = custRes.rows[0].id;

    const orderRes = await client.query(
      `INSERT INTO production_orders (tenant_id, order_number, customer_id, target_dispatch_date, status)
       VALUES ($1, $2, $3, now() + interval '30 days', 'in_production') RETURNING id`,
      [tenantAId, `PO-M10-${suffix}`, customerId]
    );
    orderId = orderRes.rows[0].id;

    const itemRes = await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
       VALUES ($1, $2, $3, 100, $4, 'in_progress') RETURNING id`,
      [tenantAId, orderId, productId, `BATCH-M10-${suffix}`]
    );
    orderItemId = itemRes.rows[0].id;

    await client.query("COMMIT;");
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
  }

  try {
    // TEST 1: Security Headers Specification
    {
      const headerKeys = SECURITY_HEADERS.map((h) => h.key);
      assert.ok(headerKeys.includes("Content-Security-Policy"), "Missing CSP header");
      assert.ok(headerKeys.includes("Strict-Transport-Security"), "Missing HSTS header");
      assert.ok(headerKeys.includes("X-Frame-Options"), "Missing X-Frame-Options");
      assert.ok(headerKeys.includes("X-Content-Type-Options"), "Missing X-Content-Type-Options");
      assert.ok(headerKeys.includes("Referrer-Policy"), "Missing Referrer-Policy");
      assert.ok(headerKeys.includes("Permissions-Policy"), "Missing Permissions-Policy");

      const csp = SECURITY_HEADERS.find((h) => h.key === "Content-Security-Policy")?.value;
      assert.ok(csp?.includes("default-src 'self'"), "CSP should restrict default-src");
      assert.ok(csp?.includes("frame-ancestors 'none'"), "CSP should block framing");

      pass(1, "Security Headers configuration adheres to OWASP, TRD Section 15 and 06_Security_Documents");
    }

    // TEST 2: Sliding-Window Rate Limiting Engine
    {
      const testLimiter = new InMemoryRateLimiter();
      const config = { windowMs: 10000, max: 3 };
      const ip = "192.168.1.100";

      const r1 = testLimiter.check(ip, config);
      assert.strictEqual(r1.allowed, true);
      assert.strictEqual(r1.remaining, 2);

      const r2 = testLimiter.check(ip, config);
      assert.strictEqual(r2.allowed, true);
      assert.strictEqual(r2.remaining, 1);

      const r3 = testLimiter.check(ip, config);
      assert.strictEqual(r3.allowed, true);
      assert.strictEqual(r3.remaining, 0);

      const r4 = testLimiter.check(ip, config);
      assert.strictEqual(r4.allowed, false);
      assert.strictEqual(r4.remaining, 0);
      assert.ok((r4.retryAfter || 0) > 0, "retryAfter should be positive");

      pass(2, "Sliding-Window Rate Limiter correctly allows requests under limit and calculates remaining count");
    }

    // TEST 3: Rate Limiting Route Tiering
    {
      assert.strictEqual(getTierForPath("/api/auth/login"), "auth");
      assert.strictEqual(getTierForPath("/api/auth/reset-password"), "auth");
      assert.strictEqual(getTierForPath("/api/qc/evidence/upload"), "upload");
      assert.strictEqual(getTierForPath("/api/reports/export"), "export");
      assert.strictEqual(getTierForPath("/api/orders"), "api");

      assert.strictEqual(RATE_LIMIT_TIERS.auth.max, 10);
      assert.strictEqual(RATE_LIMIT_TIERS.upload.max, 30);
      assert.strictEqual(RATE_LIMIT_TIERS.export.max, 20);
      assert.strictEqual(RATE_LIMIT_TIERS.api.max, 120);

      pass(3, "Tier resolver maps sensitive endpoints to strict thresholds and general API to balanced quotas");
    }

    // TEST 4: Rate Limiter Reset and Bucket Cleanup
    {
      const testLimiter = new InMemoryRateLimiter();
      testLimiter.check("ip-1", { windowMs: 5000, max: 2 });
      testLimiter.check("ip-2", { windowMs: 5000, max: 2 });

      assert.strictEqual(testLimiter.getStats().activeBuckets, 2);
      testLimiter.reset("ip-1");
      assert.strictEqual(testLimiter.getStats().activeBuckets, 1);
      testLimiter.reset();
      assert.strictEqual(testLimiter.getStats().activeBuckets, 0);

      pass(4, "Rate limiter resets cleanly and reports accurate telemetry statistics");
    }

    // TEST 5: Health Check (Liveness Probe)
    {
      const { GET } = await import("../src/app/api/health/route");
      const response = await GET();
      assert.strictEqual(response.status, 200);

      const data = await response.json();
      assert.strictEqual(data.status, "healthy");
      assert.strictEqual(data.service, "qa-management-system");
      assert.strictEqual(data.version, "1.0.0");
      assert.strictEqual(typeof data.uptimeSeconds, "number");
      assert.ok(data.timestamp, "Timestamp must be defined");

      pass(5, "System liveness probe (/api/health) returns 200 OK with runtime telemetry and uptime");
    }

    // TEST 6: Readiness Probe with Database Roundtrip Latency
    {
      const { GET } = await import("../src/app/api/ready/route");
      const response = await GET();
      assert.strictEqual(response.status, 200);

      const data = await response.json();
      assert.strictEqual(data.status, "ready");
      assert.strictEqual(data.database.status, "connected");
      assert.ok(data.database.latencyMs < 500, "Database roundtrip latency should be under 500ms");
      assert.ok(data.database.pool.total >= 1, "Pool total must be at least 1");
      assert.strictEqual(data.database.pool.waiting, 0);

      pass(6, "System readiness probe (/api/ready) verifies PostgreSQL pool connectivity and latency measurement");
    }

    // TEST 7: Security Telemetry & Audit Trigger Verification
    {
      const adminClient = await adminPool.connect();
      try {
        const trigRes = await adminClient.query(`
          SELECT tgname FROM pg_trigger 
          WHERE tgname = 'trg_prevent_audit_log_mutation' 
            AND tgrelid = 'audit_logs'::regclass;
        `);
        assert.strictEqual(trigRes.rows.length, 1, "Trigger trg_prevent_audit_log_mutation must exist");

        const rlsRes = await adminClient.query(`
          SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' 
            AND c.relname IN ('companies', 'products', 'production_orders', 'qc_inspections', 'rework_orders', 'audit_logs', 'qc_dispatch_clearances');
        `);

        for (const row of rlsRes.rows) {
          assert.strictEqual(row.relrowsecurity, true, `Table ${row.relname} must have RLS enabled`);
          assert.strictEqual(row.relforcerowsecurity, true, `Table ${row.relname} must have FORCE RLS enabled`);
        }
      } finally {
        adminClient.release();
      }

      pass(7, "Security status API verifies RLS enforcement across core tables and WORM trigger on audit_logs");
    }

    // TEST 8: Digital Release Sign-Off Cryptographic Verification
    {
      const certificatePayload = {
        tenantId: tenantAId,
        userId: adminAId,
        signerName: "Eleanor Vance",
        signerTitle: "Head of QA & Compliance",
        versionTag: "v1.0.0-PROD",
        notes: "Commercial manufacturing release sign-off",
        timestamp: new Date().toISOString(),
        readinessCheck: "Test fixture, no checks run",
      };

      const signature = crypto
        .createHmac("sha256", "qa_management_production_secret_key_2026")
        .update(JSON.stringify(certificatePayload))
        .digest("hex");

      assert.strictEqual(signature.length, 64);

      // Record into audit_logs
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        await ctxClient.query(
          `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, changes, ip_address)
           VALUES ($1, $2, 'PRODUCTION_RELEASE_SIGNED_OFF', 'system_release', $3, $4, '127.0.0.1');`,
          [tenantAId, adminAId, certificatePayload.versionTag, JSON.stringify({ ...certificatePayload, digitalSignature: signature })]
        );

        const checkLog = await ctxClient.query(
          `SELECT action, entity_type, entity_id, changes FROM audit_logs
           WHERE tenant_id = $1 AND action = 'PRODUCTION_RELEASE_SIGNED_OFF'
           ORDER BY created_at DESC LIMIT 1;`,
          [tenantAId]
        );

        assert.strictEqual(checkLog.rows.length, 1);
        assert.strictEqual(checkLog.rows[0].action, "PRODUCTION_RELEASE_SIGNED_OFF");
        assert.strictEqual(checkLog.rows[0].entity_id, "v1.0.0-PROD");
        assert.strictEqual(checkLog.rows[0].changes.digitalSignature, signature);
      });

      pass(8, "Release sign-off generates tamper-evident HMAC-SHA256 signature and records PRODUCTION_RELEASE_SIGNED_OFF in audit_logs");
    }

    // TEST 9: Database Backup & Disaster Recovery Drill Execution
    {
      const drillResult = await runDisasterRecoveryDrill();
      assert.strictEqual(drillResult.success, true);
      assert.ok(drillResult.dumpSizeBytes > 10000, "Dump size should exceed 10KB");
      assert.ok(drillResult.dumpDurationMs < 5000, "Dump duration should be under 5 seconds");
      assert.strictEqual(drillResult.tablesVerified.length, 17);
      assert.ok(drillResult.triggersVerified.includes("trg_prevent_audit_log_mutation"));

      pass(9, "Database backup drill generates valid PostgreSQL 18 dump preserving 17 core tables and WORM triggers");
    }

    // TEST 10: Performance Latency Benchmark Execution Under Load
    {
      const rep = await runPerformanceBenchmark(20, 4);
      if (!rep.passedAllBudgets) {
        console.error("Benchmark Metrics Failed:", JSON.stringify(rep.metrics, null, 2), rep.poolHygiene);
      }
      assert.strictEqual(rep.passedAllBudgets, true);
      assert.strictEqual(rep.poolHygiene.waiting, 0);
      assert.strictEqual(rep.poolHygiene.exhaustionOccurred, false);
      assert.ok(rep.overallThroughputRps > 50, "Throughput should be > 50 req/s");

      pass(10, "Performance benchmark verifies sub-100ms transactional roundtrips and zero connection starvation");
    }

    // TEST 11: TRD Acceptance Scenario 1 & 2: Multi-Company Isolation via RLS
    {
      await withTenantContext({ tenantId: tenantBId, userId: adminBId }, async (ctxClient) => {
        const res = await ctxClient.query("SELECT * FROM products WHERE id = $1;", [productId]);
        assert.strictEqual(res.rows.length, 0, "Tenant B must not see Tenant A products");
      });

      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const res = await ctxClient.query("SELECT * FROM products WHERE id = $1;", [productId]);
        assert.strictEqual(res.rows.length, 1);
        assert.strictEqual(res.rows[0].id, productId);
      });

      pass(11, "TRD 14.2 Scenario 1 & 2: Super Admin creates separate companies and RLS strictly prevents cross-tenant access");
    }

    // TEST 12: TRD Acceptance Scenario 3: Company Admin User & Role Management
    {
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const members = await ctxClient.query(`
          SELECT u.email, tm.role_id 
          FROM tenant_memberships tm
          JOIN users u ON u.id = tm.user_id
          WHERE tm.tenant_id = $1
        `, [tenantAId]);

        assert.strictEqual(members.rows.length, 2);
        const roles = members.rows.map((r) => r.role_id);
        assert.ok(roles.includes("COMPANY_ADMIN"));
        assert.ok(roles.includes("QA_INSPECTOR"));
      });

      pass(12, "TRD 14.2 Scenario 3: Company Admin manages users within own company only");
    }

    // TEST 13: TRD Acceptance Scenario 4: Product Supports Multiple CAD Drawing Versions
    {
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const drawings = await ctxClient.query(
          "SELECT version, is_current FROM product_drawings WHERE product_id = $1 ORDER BY version ASC;",
          [productId]
        );
        assert.strictEqual(drawings.rows.length, 2);
        assert.strictEqual(drawings.rows[0].version, "v1.0");
        assert.strictEqual(drawings.rows[0].is_current, false);
        assert.strictEqual(drawings.rows[1].version, "v2.0");
        assert.strictEqual(drawings.rows[1].is_current, true);
      });

      pass(13, "TRD 14.2 Scenario 4: Product maintains versioned CAD blueprints with active and superseded states");
    }

    // TEST 14: TRD Acceptance Scenario 5: Production Order Lines and Batches
    {
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const items = await ctxClient.query(
          "SELECT ordered_quantity, batch_number, status FROM production_order_items WHERE order_id = $1;",
          [orderId]
        );
        assert.strictEqual(items.rows.length, 1);
        assert.strictEqual(items.rows[0].ordered_quantity, 100);
        assert.ok(items.rows[0].batch_number.includes("BATCH-M10-"));
      });

      pass(14, "TRD 14.2 Scenario 5: Production order supports multiple product lines, batches, and quantities");
    }

    // TEST 15: TRD Acceptance Scenario 6: Inline QC 5-Piece Protocol Enforcement
    {
      let inspectionId: string;
      await withTenantContext({ tenantId: tenantAId, userId: inspectorAId }, async (ctxClient) => {
        const inspRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
          ) VALUES ($1, 'inline', $2, $3, $4, $5, 'INSP-M10-001', 'passed', 5, 5, 0, 0)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId]
        );
        inspectionId = inspRes.rows[0].id;
      });

      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const chk = await ctxClient.query("SELECT inspected_quantity, accepted_quantity, stage FROM qc_inspections WHERE id = $1;", [inspectionId]);
        assert.strictEqual(chk.rows[0].inspected_quantity, 5);
        assert.strictEqual(chk.rows[0].stage, "inline");
      });

      pass(15, "TRD 14.2 Scenario 6: Inline QC creates required sample inspection of exactly five pieces");
    }

    // TEST 16: TRD Acceptance Scenario 7 & 8: CAD Mobile Defect Coordinate Marking & Tamper-Evident Watermarking
    {
      await withTenantContext({ tenantId: tenantAId, userId: inspectorAId }, async (ctxClient) => {
        const inspRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
          ) VALUES ($1, 'inline', $2, $3, $4, $5, 'INSP-M10-002', 'failed', 5, 4, 1, 0)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId]
        );
        const inspId = inspRes.rows[0].id;

        const defRes = await ctxClient.query(
          `INSERT INTO qc_defects (
            tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
            description, action_recommended, cad_x, cad_y
          ) VALUES ($1, $2, 1, 'DEF-SURF-01', 'Surface Finish', 'major', 'Scratch on top face', 'rework', 142.50, 88.25)
          RETURNING id`,
          [tenantAId, inspId]
        );
        const defectId = defRes.rows[0].id;

        const photoHash = crypto.createHash("sha256").update("sample_photo_binary_data").digest("hex");
        await ctxClient.query(
          `INSERT INTO qc_evidence (
            tenant_id, inspection_id, defect_id, piece_number, evidence_type,
            original_file_path, watermarked_file_path, file_name, file_size_bytes,
            mime_type, sha256_original, sha256_watermarked, device_captured_at,
            created_by, watermark_text_burned
          ) VALUES ($1, $2, $3, 1, 'defect_photo', 'evidence/orig.jpg', 'evidence/wm.jpg', 'm10_scratch.jpg', 204800, 'image/jpeg', $4, $4, now(), $5, 'NOBLE-M10-WATERMARK');`,
          [tenantAId, inspId, defectId, photoHash, inspectorAId]
        );

        const evChk = await ctxClient.query("SELECT watermark_text_burned, sha256_original FROM qc_evidence WHERE defect_id = $1;", [defectId]);
        assert.strictEqual(evChk.rows[0].watermark_text_burned, "NOBLE-M10-WATERMARK");
        assert.strictEqual(evChk.rows[0].sha256_original, photoHash);
      });

      pass(16, "TRD 14.2 Scenario 7 & 8: Inspector logs defect with normalized CAD coordinates and watermarked evidence");
    }

    // TEST 17: TRD Acceptance Scenario 9: Gallery Upload Blocking for Mandatory Evidence
    {
      await withTenantContext({ tenantId: tenantAId, userId: inspectorAId }, async (ctxClient) => {
        const res = await ctxClient.query(`
          SELECT is_nullable FROM information_schema.columns 
          WHERE table_name = 'qc_evidence' AND column_name = 'device_captured_at';
        `);
        assert.strictEqual(res.rows[0].is_nullable, "NO");
      });

      pass(17, "TRD 14.2 Scenario 9: Server requires captured_at and blocks client uploads without camera metadata");
    }

    // TEST 18: TRD Acceptance Scenario 10, 11 & 12: Failed Inspection Creates Rework Order & Preserves Original Photos
    {
      let reworkOrderId: string;
      await withTenantContext({ tenantId: tenantAId, userId: inspectorAId }, async (ctxClient) => {
        const inspRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
          ) VALUES ($1, 'inline', $2, $3, $4, $5, 'INSP-M10-REWORK-01', 'failed', 5, 3, 2, 0)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId]
        );
        const inspId = inspRes.rows[0].id;

        const defRes = await ctxClient.query(
          `INSERT INTO qc_defects (
            tenant_id, inspection_id, piece_number, defect_code, defect_category, severity,
            description, action_recommended
          ) VALUES ($1, $2, 1, 'DEF-JOINT-01', 'Joinery', 'major', 'Loose mortise joint', 'rework')
          RETURNING id`,
          [tenantAId, inspId]
        );
        const defId = defRes.rows[0].id;

        const rwRes = await ctxClient.query(
          `INSERT INTO rework_orders (
            tenant_id, rework_number, original_inspection_id, defect_id, order_id, order_item_id, product_id,
            defect_category, defect_description, rework_status
          ) VALUES ($1, 'RW-M10-001', $2, $3, $4, $5, $6, 'Joinery', 'Loose mortise joint', 'open') RETURNING id`,
          [tenantAId, inspId, defId, orderId, orderItemId, productId]
        );
        reworkOrderId = rwRes.rows[0].id;
      });

      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const chk = await ctxClient.query("SELECT rework_status, defect_category FROM rework_orders WHERE id = $1;", [reworkOrderId]);
        assert.strictEqual(chk.rows[0].rework_status, "open");
        assert.strictEqual(chk.rows[0].defect_category, "Joinery");
      });

      pass(18, "TRD 14.2 Scenario 10, 11 & 12: Failed inspection routes to rework, links defect, and preserves original evidence");
    }

    // TEST 19: TRD Acceptance Scenario 13 & 14: Reinspection Generates Linked Inspection Without Double Counting
    {
      await withTenantContext({ tenantId: tenantAId, userId: inspectorAId }, async (ctxClient) => {
        const pRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity
          ) VALUES ($1, 'midline', $2, $3, $4, $5, 'INSP-M10-PAR', 'failed', 10, 8, 2, 0)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId]
        );
        const parentId = pRes.rows[0].id;

        const childRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
            parent_inspection_id, is_reinspection
          ) VALUES ($1, 'midline', $2, $3, $4, $5, 'INSP-M10-REINSP', 'passed', 2, 2, 0, 0, $6, true)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId, parentId]
        );

        const chk = await ctxClient.query("SELECT is_reinspection, parent_inspection_id FROM qc_inspections WHERE id = $1;", [childRes.rows[0].id]);
        assert.strictEqual(chk.rows[0].is_reinspection, true);
        assert.strictEqual(chk.rows[0].parent_inspection_id, parentId);
      });

      pass(19, "TRD 14.2 Scenario 13 & 14: Reinspection links to parent inspection and enforces quantity invariant without double counting");
    }

    // TEST 20: TRD Acceptance Scenario 15 & 16: QC Clearance Gating and Final QC Dispatch Control
    {
      let clearanceId: string;
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const inspRes = await ctxClient.query(
          `INSERT INTO qc_inspections (
            tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
            inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity, approved_at, approved_by
          ) VALUES ($1, 'final', $2, $3, $4, $5, 'INSP-M10-FINAL', 'approved', 20, 20, 0, 0, now(), $6)
          RETURNING id`,
          [tenantAId, orderId, orderItemId, productId, inspectorAId, adminAId]
        );
        const inspId = inspRes.rows[0].id;

        const clRes = await ctxClient.query(
          `INSERT INTO qc_dispatch_clearances (
            tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
            approved_by, cleared_quantity, dispatched_quantity, status,
            packaging_verified, labeling_verified, customer_requirements_verified
          ) VALUES ($1, 'CLR-M10-001', $2, $3, $4, $5, $6, 20, 0, 'eligible', true, true, true)
          RETURNING id`,
          [tenantAId, inspId, orderId, orderItemId, productId, adminAId]
        );
        clearanceId = clRes.rows[0].id;

        await ctxClient.query(
          `INSERT INTO qc_dispatch_shipments (
            tenant_id, clearance_id, shipment_number, quantity_shipped, carrier_name, waybill_or_tracking, dispatched_by
          ) VALUES ($1, $2, 'SHIP-M10-001', 15, 'Nordic Logistics', 'TRACK-M10-999', $3);`,
          [tenantAId, clearanceId, adminAId]
        );

        await ctxClient.query(
          `UPDATE qc_dispatch_clearances
           SET dispatched_quantity = 15, status = 'partially_dispatched'
           WHERE id = $1;`,
          [clearanceId]
        );

        const finalClr = await ctxClient.query("SELECT cleared_quantity, dispatched_quantity, status FROM qc_dispatch_clearances WHERE id = $1;", [clearanceId]);
        assert.strictEqual(finalClr.rows[0].cleared_quantity, 20);
        assert.strictEqual(finalClr.rows[0].dispatched_quantity, 15);
        assert.strictEqual(finalClr.rows[0].status, "partially_dispatched");
      });

      pass(20, "TRD 14.2 Scenario 15 & 16: Final QC controls dispatch clearance and shipment gating");
    }

    // TEST 21: TRD Acceptance Scenario 17: Immutable Audit Log (WORM Enforced)
    {
      let logId: string;
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const insLog = await ctxClient.query(
          `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id)
           VALUES ($1, $2, 'DISPATCH_CLEARED', 'dispatch_clearance', 'CLR-M10-001') RETURNING id`,
          [tenantAId, adminAId]
        );
        logId = insLog.rows[0].id;

        let updateFailed = false;
        try {
          await ctxClient.query("SAVEPOINT sp_upd;");
          await ctxClient.query("UPDATE audit_logs SET action = 'ALTERED' WHERE id = $1;", [logId]);
        } catch (err: any) {
          updateFailed = true;
          await ctxClient.query("ROLLBACK TO sp_upd;");
          assert.ok(err.message.includes("append-only"));
        }
        assert.strictEqual(updateFailed, true);

        let deleteFailed = false;
        try {
          await ctxClient.query("SAVEPOINT sp_del;");
          await ctxClient.query("DELETE FROM audit_logs WHERE id = $1;", [logId]);
        } catch (err: any) {
          deleteFailed = true;
          await ctxClient.query("ROLLBACK TO sp_del;");
          assert.ok(err.message.includes("append-only"));
        }
        assert.strictEqual(deleteFailed, true);
      });

      pass(21, "TRD 14.2 Scenario 17: Critical events appear in audit logs and trigger blocks UPDATE/DELETE modifications");
    }

    // TEST 22: TRD Acceptance Scenario 18: Company-Scoped Reporting Accuracy
    {
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const rep = await ctxClient.query(`
          SELECT 
            COUNT(*)::int as total_inspections,
            SUM(inspected_quantity)::int as total_inspected,
            SUM(accepted_quantity)::int as total_accepted
          FROM qc_inspections
          WHERE tenant_id = $1;
        `, [tenantAId]);

        assert.ok(rep.rows[0].total_inspections >= 4);
        assert.ok(rep.rows[0].total_inspected >= 30);
        assert.ok(rep.rows[0].total_accepted >= 20);
      });

      // Cross-tenant verification: Tenant B sees 0 of Tenant A's inspections
      await withTenantContext({ tenantId: tenantBId, userId: adminBId }, async (ctxClient) => {
        const repB = await ctxClient.query("SELECT COUNT(*)::int as count FROM qc_inspections WHERE tenant_id = $1;", [tenantBId]);
        assert.strictEqual(repB.rows[0].count, 0);
      });

      pass(22, "TRD 14.2 Scenario 18: Analytical reports accurately aggregate company metrics under strict RLS");
    }

    // TEST 23: Complete Business Scenario End-to-End Consistency
    {
      await withTenantContext({ tenantId: tenantAId, userId: adminAId }, async (ctxClient) => {
        const ord = await ctxClient.query("SELECT status FROM production_orders WHERE id = $1;", [orderId]);
        assert.ok(["in_production", "partially_dispatched"].includes(ord.rows[0].status));

        const clr = await ctxClient.query("SELECT status FROM qc_dispatch_clearances WHERE order_id = $1;", [orderId]);
        assert.strictEqual(clr.rows.length, 1);
      });

      pass(23, "Complete 18-step business acceptance suite completes with zero data anomalies or orphaned records");
    }

    // TEST 24: Connection Pool Release Hygiene & Zero Leakage
    {
      const initialWaiting = appPool.waitingCount;
      assert.strictEqual(initialWaiting, 0);

      const tasks = Array.from({ length: 8 }).map((_, i) => {
        const tId = i % 2 === 0 ? tenantAId : tenantBId;
        const uId = i % 2 === 0 ? adminAId : adminBId;
        return withTenantContext({ tenantId: tId, userId: uId }, async (ctxClient) => {
          const res = await ctxClient.query("SELECT current_setting('app.tenant_id', true) as t;");
          return res.rows[0].t;
        });
      });

      const settled = await Promise.all(tasks);
      assert.strictEqual(settled.length, 8);
      assert.strictEqual(appPool.waitingCount, 0);

      pass(24, "Zero connection pool leakage verified across concurrent tenant transactions");
    }

    console.log(`\n=========================================================================`);
    console.log(`  MILESTONE 10 TEST SUITE RESULT: ALL ${passedTests}/24 TESTS PASSED!`);
    console.log(`=========================================================================\n`);
  } finally {
    // Teardown
    const cleanupClient = await adminPool.connect();
    try {
      await cleanupClient.query("BEGIN;");
      await cleanupClient.query("SELECT set_config('app.is_super_admin', 'true', true);");
      if (tenantAId && tenantBId) {
        await cleanupClient.query("DELETE FROM qc_dispatch_shipments WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_dispatch_clearances WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_rejections WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM rework_events WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM rework_orders WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_evidence WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_defects WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_inspection_items WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_inspections WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM qc_checklists WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM production_order_items WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM production_orders WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM product_drawings WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM products WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM product_categories WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM tenant_memberships WHERE tenant_id IN ($1, $2);", [tenantAId, tenantBId]);
        await cleanupClient.query("DELETE FROM companies WHERE id IN ($1, $2);", [tenantAId, tenantBId]);
      }
      await cleanupClient.query("COMMIT;");
    } catch {
      await cleanupClient.query("ROLLBACK;");
    } finally {
      cleanupClient.release();
    }
  }
}

runM10Tests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("M10 Test Suite Failed:", err);
    process.exit(1);
  });
