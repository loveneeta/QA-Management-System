import assert from "node:assert";
import crypto from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { createSession, SESSION_COOKIE_NAME } from "../src/lib/auth/session";
import { StageBarChart, TrendAreaChart, type StageMetricItem } from "../src/components/QualityCharts";
import { GET as dashboardGet } from "../src/app/api/reports/dashboard/route";
import { GET as drawingsGet, POST as drawingsPost } from "../src/app/api/products/[id]/drawings/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";

function request(path: string, method: string, sessionId?: string, body?: unknown) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      "Content-Type": "application/json", Origin: "http://localhost:3000", Host: "localhost:3000",
      ...(sessionId ? { Cookie: `${SESSION_COOKIE_NAME}=${sessionId}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function run() {
  console.log("\n  M18 — DASHBOARD CHARTS, CAD SPECIFICATIONS & LOGIN RETRY\n");
  let passed = 0;
  let failed = 0;
  async function check(name: string, fn: () => Promise<void> | void) {
    try { await fn(); console.log(`  [PASS] ${name}`); passed++; }
    catch (err) { console.error(`  [FAIL] ${name} — ${err instanceof Error ? err.message : String(err)}`); failed++; }
  }

  const runId = crypto.randomBytes(4).toString("hex");
  const password = "M18TestPass!2026";
  const email = `m18_${runId}@test.internal`;
  const client = await adminPool.connect();
  let tenantId = "", userId = "", productId = "";
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");
    tenantId = (await client.query(
      `INSERT INTO companies (code, name, domain, watermark_text, status) VALUES ($1, $2, $3, 'M18-WM', 'active') RETURNING id`,
      [`M18_${runId}`, `M18 Tenant ${runId}`, `m18-${runId}.test`])).rows[0].id;
    userId = (await client.query(
      `INSERT INTO users (email, password_hash, full_name, status, mfa_enabled) VALUES ($1, $2, 'M18 Manager', 'active', false) RETURNING id`,
      [email, await hashPassword(password)])).rows[0].id;
    await client.query(`INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status) VALUES ($1, $2, 'QA_MANAGER', 'active')`, [tenantId, userId]);
    const categoryId = (await client.query(
      `INSERT INTO product_categories (tenant_id, code, name) VALUES ($1, $2, 'Tables') RETURNING id`, [tenantId, `CAT-${runId}`])).rows[0].id;
    productId = (await client.query(
      `INSERT INTO products (tenant_id, category_id, sku, name, status) VALUES ($1, $2, $3, 'Oak Table', 'active') RETURNING id`,
      [tenantId, categoryId, `SKU-${runId}`])).rows[0].id;
    const orderId = (await client.query(
      `INSERT INTO production_orders (tenant_id, order_number, status, target_dispatch_date) VALUES ($1, $2, 'completed', CURRENT_DATE + 14) RETURNING id`,
      [tenantId, `ORD-${runId}`])).rows[0].id;
    const itemId = (await client.query(
      `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, status) VALUES ($1, $2, $3, 10, 'in_production') RETURNING id`,
      [tenantId, orderId, productId])).rows[0].id;
    await client.query(
      `INSERT INTO qc_inspections (tenant_id, inspection_number, order_id, order_item_id, product_id, inspector_id, stage, status,
         inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity)
       VALUES ($1, $2, $3, $4, $5, $6, 'inline', 'submitted', 5, 2, 2, 1)`,
      [tenantId, `QC-${runId}`, orderId, itemId, productId, userId]);
    await client.query("COMMIT;");
  } catch (err) {
    await client.query("ROLLBACK;");
    throw err;
  } finally {
    client.release();
  }
  const { sessionId } = await createSession({ userId, tenantId, roleId: "QA_MANAGER" });
  const params = { params: Promise.resolve({ id: productId }) };

  await check("Dashboard API output draws a stage chart with real numbers", async () => {
    const res = await dashboardGet(request("/api/reports/dashboard", "GET", sessionId));
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.kpis.orders.completed, 1);
    const html = renderToStaticMarkup(React.createElement(StageBarChart, { data: data.stageMetrics as StageMetricItem[] }));
    assert.ok(!/NaN|undefined/.test(html), "chart contains NaN/undefined");
    assert.ok(html.includes("inline: 5 inspected (2 accepted, 2 rework, 1 rejected"));
  });

  await check("Chart axis labels never repeat", () => {
    for (const value of [1, 2, 3, 7, 40, 999]) {
      const html = renderToStaticMarkup(React.createElement(TrendAreaChart, { points: [{ label: "a", value }] }));
      const labels = [...html.matchAll(/text-anchor="end"[^>]*>([^<]+)</g)].map((m) => m[1]);
      assert.ok(labels.length >= 2 && new Set(labels).size === labels.length, `${value}: ${labels}`);
      assert.ok(Number(labels.at(-1)) >= value);
    }
  });

  const upload = { drawingNumber: `DWG-${runId}`, title: "Table top", version: "v1.0", fileName: "top.pdf",
    mimeType: "application/pdf", fileBase64: Buffer.from("%PDF-1.4 m18").toString("base64") };
  const specifications = { edgeProfile: "R15 fillet", thicknessMm: 35, bendRadiusMm: 0, bendAngleDeg: 90 };

  await check("CAD specifications are saved and returned with the drawing", async () => {
    const res = await drawingsPost(request(`/api/products/${productId}/drawings`, "POST", sessionId, { ...upload, specifications }), params);
    assert.strictEqual(res.status, 201);
    const list = await (await drawingsGet(request(`/api/products/${productId}/drawings`, "GET", sessionId), params)).json();
    assert.deepStrictEqual(list.drawings[0].metadata.specifications, specifications);
  });

  await check("Drawings without specifications still upload", async () => {
    const res = await drawingsPost(request(`/api/products/${productId}/drawings`, "POST", sessionId, { ...upload, version: "v2.0", specifications: {} }), params);
    assert.strictEqual(res.status, 201);
    assert.strictEqual((await res.json()).drawing.metadata.specifications, undefined);
  });

  await check("Invalid CAD specifications are rejected", async () => {
    for (const bad of [{ thicknessMm: -1 }, { thicknessMm: 0 }, { bendAngleDeg: 361 }, { edgeProfile: "x".repeat(121) }, { unknown: 1 }]) {
      const res = await drawingsPost(request(`/api/products/${productId}/drawings`, "POST", sessionId, { ...upload, specifications: bad }), params);
      assert.strictEqual(res.status, 400, JSON.stringify(bad));
    }
  });

  await check("Database outages are retryable and do not use up the login limit", async () => {
    const connect = adminPool.connect;
    const logError = console.error;
    try {
      console.error = () => {};
      (adminPool as unknown as { connect: () => Promise<never> }).connect = () => Promise.reject(new Error("simulated cold start"));
      for (let i = 0; i < 8; i++) {
        const res = await loginPost(request("/api/auth/login", "POST", undefined, { email, password }));
        assert.strictEqual(res.status, 503);
        assert.strictEqual((await res.json()).retryable, true);
      }
    } finally {
      adminPool.connect = connect;
      console.error = logError;
    }
    const res = await loginPost(request("/api/auth/login", "POST", undefined, { email, password }));
    assert.strictEqual(res.status, 200);
  });

  await check("Wrong passwords are still rate limited and never marked retryable", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await loginPost(request("/api/auth/login", "POST", undefined, { email, password: "WrongPassword!1" }));
      statuses.push(res.status);
      assert.strictEqual((await res.json()).retryable, undefined);
    }
    assert.strictEqual(statuses[0], 401);
    assert.strictEqual(statuses.at(-1), 429);
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  await adminPool.end();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => { console.error("M18 test suite crashed:", err); process.exit(1); });
