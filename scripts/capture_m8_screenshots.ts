import puppeteer from "puppeteer-core";
import path from "path";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";
import { spawn } from "child_process";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function seedM8Data() {
  console.log("Seeding comprehensive Final QC & Dispatch Clearance data for Noble Crafts...");
  const client = await adminPool.connect();
  try {
    await client.query("BEGIN;");
    await client.query("SELECT set_config('app.is_super_admin', 'true', true);");

    const pwHash = await hashPassword("Password123!");

    // 1. Company
    let tenantId: string;
    const cRes = await client.query("SELECT id FROM companies WHERE code = 'NOBLE'");
    if (cRes.rows.length === 0) {
      const insC = await client.query(
        `INSERT INTO companies (code, name, status, watermark_text)
         VALUES ('NOBLE', 'Noble Crafts & Furniture Ltd', 'active', 'NOBLE-FINAL-QC-VERIFIED')
         RETURNING id`
      );
      tenantId = insC.rows[0].id;
    } else {
      tenantId = cRes.rows[0].id;
    }

    // 2. Users
    let managerId: string;
    const mRes = await client.query("SELECT id FROM users WHERE email = 'manager@noblecrafts.com'");
    if (mRes.rows.length === 0) {
      const insM = await client.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ('manager@noblecrafts.com', $1, 'Eleanor Vance (QA Manager)', 'active')
         RETURNING id`,
        [pwHash]
      );
      managerId = insM.rows[0].id;
    } else {
      managerId = mRes.rows[0].id;
    }

    // Ensure Tenant Membership
    const tmRes = await client.query(
      `SELECT id FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, managerId]
    );
    if (tmRes.rows.length === 0) {
      await client.query(
        `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
         VALUES ($1, $2, 'QA_MANAGER', 'active')`,
        [tenantId, managerId]
      );
    }

    // 3. Floor & Department
    let floorId: string;
    const fRes = await client.query("SELECT id FROM factory_floors WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (fRes.rows.length === 0) {
      const insF = await client.query(
        `INSERT INTO factory_floors (tenant_id, name, code, status)
         VALUES ($1, 'Final QC & Packaging Bay', 'FL-FINAL-01', 'active') RETURNING id`,
        [tenantId]
      );
      floorId = insF.rows[0].id;
    } else {
      floorId = fRes.rows[0].id;
    }

    // 4. Product Category & Product
    let categoryId: string;
    const catRes = await client.query("SELECT id FROM product_categories WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (catRes.rows.length === 0) {
      const insCat = await client.query(
        `INSERT INTO product_categories (tenant_id, name, code)
         VALUES ($1, 'Artisan Dining Collection', 'CAT-DIN-01') RETURNING id`,
        [tenantId]
      );
      categoryId = insCat.rows[0].id;
    } else {
      categoryId = catRes.rows[0].id;
    }

    let productId: string;
    const pRes = await client.query("SELECT id FROM products WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (pRes.rows.length === 0) {
      const insP = await client.query(
        `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
         VALUES ($1, $2, 'Nordic White Oak Dining Table', 'NOB-DT-240', 'Natural Satin Polyurethane', 'active') RETURNING id`,
        [tenantId, categoryId]
      );
      productId = insP.rows[0].id;
    } else {
      productId = pRes.rows[0].id;
    }

    // 5. Customer & Production Order (25 units ordered)
    let customerId: string;
    const custRes = await client.query("SELECT id FROM customers WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (custRes.rows.length === 0) {
      const insCust = await client.query(
        `INSERT INTO customers (tenant_id, name, code, contact_email)
         VALUES ($1, 'Stockholm Interior Living AB', 'STK-INT-01', 'orders@stockholmliving.se') RETURNING id`,
        [tenantId]
      );
      customerId = insCust.rows[0].id;
    } else {
      customerId = custRes.rows[0].id;
    }

    let orderId: string;
    let orderItemId: string;
    const poRes = await client.query("SELECT id FROM production_orders WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (poRes.rows.length === 0) {
      const insPo = await client.query(
        `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
         VALUES ($1, $2, 'PO-2026-9042', CURRENT_DATE, CURRENT_DATE + INTERVAL '7 days', 'partially_dispatched', 'urgent') RETURNING id`,
        [tenantId, customerId]
      );
      orderId = insPo.rows[0].id;

      const insPoi = await client.query(
        `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status, final_qc_cleared_quantity, dispatched_quantity)
         VALUES ($1, $2, $3, 25, 'BATCH-OAK-092', 'in_production', 22, 14) RETURNING id`,
        [tenantId, orderId, productId]
      );
      orderItemId = insPoi.rows[0].id;
    } else {
      orderId = poRes.rows[0].id;
      const itemRes = await client.query("SELECT id FROM production_order_items WHERE order_id = $1 LIMIT 1", [orderId]);
      orderItemId = itemRes.rows[0].id;
    }

    // 6. Final QC Inspection (25 inspected: 22 accepted, 2 rework, 1 rejected)
    let inspectionId: string;
    const inspRes = await client.query("SELECT id FROM qc_inspections WHERE tenant_id = $1 AND stage = 'final'", [tenantId]);
    if (inspRes.rows.length === 0) {
      const insInsp = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           floor_id, inspector_id, inspected_quantity, accepted_quantity,
           rework_quantity, rejected_quantity, status, approved_by, approved_at
         ) VALUES (
           $1, 'QC-FIN-2026-0042', 'final', $2, $3, $4,
           $5, $6, 25, 22,
           2, 1, 'approved', $6, NOW()
         ) RETURNING id`,
        [tenantId, orderId, orderItemId, productId, floorId, managerId]
      );
      inspectionId = insInsp.rows[0].id;

      // PRD 8.3 Checklist items
      const items = [
        { name: "Overall appearance, color uniformity & scratch-free finish", type: "visual", tol: "Zero visible defects" },
        { name: "Joinery, stability & leg levelness (wobble-free)", type: "assembly", tol: "±1.0mm deviation max" },
        { name: "Overall dimensions check (2400 x 1000 x 760mm)", type: "dimension", tol: "±2.0mm tolerance" },
        { name: "Cleanliness & hardware torque completeness", type: "cleanliness", tol: "100% dust/sticker free" },
        { name: "Packaging quality & 5-ply carton drop-test compliance", type: "packaging", tol: "Edge/corner foam padding verified" },
        { name: "Barcode labeling & customer PO shipping mark verification", type: "labeling", tol: "Scannable barcode & accurate markings" },
      ];

      for (const it of items) {
        await client.query(
          `INSERT INTO qc_inspection_items (tenant_id, inspection_id, piece_number, item_name, item_type, remarks, result)
           VALUES ($1, $2, 1, $3, $4, $5, 'pass')`,
          [tenantId, inspectionId, it.name, it.type, it.tol]
        );
      }
    } else {
      inspectionId = inspRes.rows[0].id;
    }

    // 7. Dispatch Clearance (DSP-2026-0018: 22 cleared, 14 dispatched, 8 remaining)
    let clearanceId: string;
    const clRes = await client.query("SELECT id FROM qc_dispatch_clearances WHERE tenant_id = $1", [tenantId]);
    if (clRes.rows.length === 0) {
      const insCl = await client.query(
        `INSERT INTO qc_dispatch_clearances (
           tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
           approved_by, cleared_quantity, dispatched_quantity, status, packaging_verified,
           labeling_verified, customer_requirements_verified, notes
         ) VALUES (
           $1, 'DSP-2026-0018', $2, $3, $4, $5,
           $6, 22, 14, 'partially_dispatched', true,
           true, true, 'Approved by QA Manager Eleanor Vance. All drop-test packaging and barcode labeling compliant.'
         ) RETURNING id`,
        [tenantId, inspectionId, orderId, orderItemId, productId, managerId]
      );
      clearanceId = insCl.rows[0].id;
    } else {
      clearanceId = clRes.rows[0].id;
    }

    // 8. Dispatch Shipment (SHP-2026-0018: 14 units dispatched)
    const shpRes = await client.query("SELECT id FROM qc_dispatch_shipments WHERE tenant_id = $1", [tenantId]);
    if (shpRes.rows.length === 0) {
      await client.query(
        `INSERT INTO qc_dispatch_shipments (
           tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
           quantity_shipped, destination_address, dispatched_by, notes
         ) VALUES (
           $1, $2, 'SHP-2026-0018', 'WB-982410982', 'Blue Dart Global Express',
           14, 'Stockholm Port Hub & Distribution Center, SE-103 16 Stockholm', $3,
           'Consignment release under Gate Pass GP-4091. 14 units securely palletized with stretch wrapping.'
         )`,
        [tenantId, clearanceId, managerId]
      );
    }

    await client.query("COMMIT;");
    console.log("Seeding completed successfully.");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Seeding error:", err);
    throw err;
  } finally {
    client.release();
  }
}

async function captureScreenshots() {
  await seedM8Data();

  console.log("=== Launching Edge Headless to Capture Milestone 8 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--window-size=1440,900"],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  try {
    // 1. Authenticate as QA Manager via API
    console.log("Authenticating as Eleanor Vance (QA Manager)...");
    await page.goto("http://localhost:3000/login", { waitUntil: "networkidle0" });
    await page.evaluate(async () => {
      await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "manager@noblecrafts.com",
          password: "Password123!",
        }),
      });
    });

    console.log("Navigating to http://localhost:3000/ ...");
    await page.goto("http://localhost:3000/", { waitUntil: "networkidle0" });
    await new Promise((r) => setTimeout(r, 2000));

    // 2. Switch to Final QC & Dispatch tab
    console.log("Switching to Final QC & Dispatch tab...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => b.textContent && b.textContent.includes("Final QC & Dispatch"));
      if (btn) btn.click();
    });
    await new Promise((r) => setTimeout(r, 2000));

    // SCREENSHOT 1: Final QC & Dispatch Clearances Register
    console.log("Capturing 1: m8_final_qc_dashboard.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m8_final_qc_dashboard.png"),
      fullPage: false,
    });

    // SCREENSHOT 2: Final QC Inspections Register
    console.log("Capturing 2: m8_final_qc_inspections.png...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => b.textContent && b.textContent.includes("Final QC Inspections"));
      if (btn) btn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m8_final_qc_inspections.png"),
      fullPage: false,
    });

    // SCREENSHOT 3: Dispatch Shipment Records Log
    console.log("Capturing 3: m8_shipment_history_log.png...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => b.textContent && b.textContent.includes("Shipment Records"));
      if (btn) btn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m8_shipment_history_log.png"),
      fullPage: false,
    });

    // SCREENSHOT 4: Shipment Dispatch Release Modal
    console.log("Capturing 4: m8_dispatch_shipment_modal.png...");
    // Switch back to clearances
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => b.textContent && b.textContent.includes("Dispatch Clearances"));
      if (btn) btn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    // Click "Ship" button
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const shipBtn = buttons.find((b) => b.textContent && b.textContent.includes("Ship"));
      if (shipBtn) shipBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m8_dispatch_shipment_modal.png"),
      fullPage: false,
    });

    // SCREENSHOT 5: Mobile Viewport
    console.log("Capturing 5: m8_final_qc_mobile.png...");
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    // Close modal if open
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const cancelBtn = buttons.find((b) => b.textContent && b.textContent.includes("Cancel"));
      if (cancelBtn) cancelBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m8_final_qc_mobile.png"),
      fullPage: false,
    });

    console.log("=== All 5 Milestone 8 Screenshots successfully captured! ===");
  } catch (err) {
    console.error("Screenshot capture error:", err);
    throw err;
  } finally {
    await browser.close();
    await adminPool.end();
  }
}

captureScreenshots().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
