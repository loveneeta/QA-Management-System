import puppeteer from "puppeteer-core";
import path from "path";
import { adminPool } from "../src/db";
import { hashPassword } from "../src/lib/auth/password";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function seedM9VisualData() {
  console.log("Seeding realistic multi-stage reporting & analytics dataset for Noble Crafts...");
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
         VALUES ('NOBLE', 'Noble Crafts & Furniture Ltd', 'active', 'NOBLE-OFFICIAL-QUALITY-AUDIT')
         RETURNING id`
      );
      tenantId = insC.rows[0].id;
    } else {
      tenantId = cRes.rows[0].id;
    }

    // 2. User (Eleanor Vance - QA Manager)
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

    // 3. User (Viktor Lind - Senior Inspector)
    let inspectorId: string;
    const iRes = await client.query("SELECT id FROM users WHERE email = 'inspector@noblecrafts.com'");
    if (iRes.rows.length === 0) {
      const insI = await client.query(
        `INSERT INTO users (email, password_hash, full_name, status)
         VALUES ('inspector@noblecrafts.com', $1, 'Viktor Lind (Lead Inspector)', 'active')
         RETURNING id`,
        [pwHash]
      );
      inspectorId = insI.rows[0].id;
    } else {
      inspectorId = iRes.rows[0].id;
    }

    // Memberships
    await client.query(
      `INSERT INTO tenant_memberships (tenant_id, user_id, role_id, status)
       VALUES ($1, $2, 'QA_MANAGER', 'active'),
              ($1, $3, 'QA_INSPECTOR', 'active')
       ON CONFLICT DO NOTHING`,
      [tenantId, managerId, inspectorId]
    );

    // 4. Products & Categories
    let categoryId: string;
    const catRes = await client.query("SELECT id FROM product_categories WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (catRes.rows.length === 0) {
      const insCat = await client.query(
        `INSERT INTO product_categories (tenant_id, name, code)
         VALUES ($1, 'Scandinavian Oak Living', 'CAT-SCAN-01') RETURNING id`,
        [tenantId]
      );
      categoryId = insCat.rows[0].id;
    } else {
      categoryId = catRes.rows[0].id;
    }

    let product1Id: string;
    let product2Id: string;
    const p1Res = await client.query("SELECT id FROM products WHERE tenant_id = $1 AND sku = 'NOB-TBL-240'", [tenantId]);
    if (p1Res.rows.length === 0) {
      const insP1 = await client.query(
        `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
         VALUES ($1, $2, 'Solid Oak Dining Table (240cm)', 'NOB-TBL-240', 'Natural Satin Polyurethane', 'active') RETURNING id`,
        [tenantId, categoryId]
      );
      product1Id = insP1.rows[0].id;
    } else {
      product1Id = p1Res.rows[0].id;
    }

    const p2Res = await client.query("SELECT id FROM products WHERE tenant_id = $1 AND sku = 'NOB-CHR-082'", [tenantId]);
    if (p2Res.rows.length === 0) {
      const insP2 = await client.query(
        `INSERT INTO products (tenant_id, category_id, name, sku, finish, status)
         VALUES ($1, $2, 'Artisan Solid Teak Chair', 'NOB-CHR-082', 'Matte Walnut Lacquer', 'active') RETURNING id`,
        [tenantId, categoryId]
      );
      product2Id = insP2.rows[0].id;
    } else {
      product2Id = p2Res.rows[0].id;
    }

    // 5. Customer & Production Orders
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

    // PO 1: Tables
    let order1Id: string;
    let order1ItemId: string;
    const po1Res = await client.query("SELECT id FROM production_orders WHERE tenant_id = $1 AND order_number = 'PO-2026-8801'", [tenantId]);
    if (po1Res.rows.length === 0) {
      const insPo1 = await client.query(
        `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
         VALUES ($1, $2, 'PO-2026-8801', CURRENT_DATE - INTERVAL '15 days', CURRENT_DATE + INTERVAL '5 days', 'partially_dispatched', 'urgent') RETURNING id`,
        [tenantId, customerId]
      );
      order1Id = insPo1.rows[0].id;

      const insPoi1 = await client.query(
        `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status, final_qc_cleared_quantity, dispatched_quantity)
         VALUES ($1, $2, $3, 30, 'BATCH-OAK-088', 'in_production', 26, 16) RETURNING id`,
        [tenantId, order1Id, product1Id]
      );
      order1ItemId = insPoi1.rows[0].id;
    } else {
      order1Id = po1Res.rows[0].id;
      const itRes = await client.query("SELECT id FROM production_order_items WHERE order_id = $1 LIMIT 1", [order1Id]);
      order1ItemId = itRes.rows[0].id;
    }

    // PO 2: Chairs
    let order2Id: string;
    let order2ItemId: string;
    const po2Res = await client.query("SELECT id FROM production_orders WHERE tenant_id = $1 AND order_number = 'PO-2026-8802'", [tenantId]);
    if (po2Res.rows.length === 0) {
      const insPo2 = await client.query(
        `INSERT INTO production_orders (tenant_id, customer_id, order_number, order_date, target_dispatch_date, status, priority)
         VALUES ($1, $2, 'PO-2026-8802', CURRENT_DATE - INTERVAL '8 days', CURRENT_DATE + INTERVAL '12 days', 'in_production', 'standard') RETURNING id`,
        [tenantId, customerId]
      );
      order2Id = insPo2.rows[0].id;

      const insPoi2 = await client.query(
        `INSERT INTO production_order_items (tenant_id, order_id, product_id, ordered_quantity, batch_number, status)
         VALUES ($1, $2, $3, 60, 'BATCH-TEAK-091', 'in_production') RETURNING id`,
        [tenantId, order2Id, product2Id]
      );
      order2ItemId = insPoi2.rows[0].id;
    } else {
      order2Id = po2Res.rows[0].id;
      const itRes = await client.query("SELECT id FROM production_order_items WHERE order_id = $1 LIMIT 1", [order2Id]);
      order2ItemId = itRes.rows[0].id;
    }

    // 6. Inspections across stages
    // Stage 1: Inline QC
    const inlCheck = await client.query("SELECT id FROM qc_inspections WHERE tenant_id = $1 AND stage = 'inline'", [tenantId]);
    if (inlCheck.rows.length === 0) {
      const insInl = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
           is_reinspection, status, approved_by, approved_at, created_at
         ) VALUES (
           $1, 'QC-INL-2026-0101', 'inline', $2, $3, $4,
           $5, 5, 4, 1, 0,
           false, 'approved', $6, NOW() - INTERVAL '12 days', NOW() - INTERVAL '12 days'
         ) RETURNING id`,
        [tenantId, order1Id, order1ItemId, product1Id, inspectorId, managerId]
      );
      await client.query(
        `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
         VALUES ($1, $2, 5, 'DEF-SURF-01', 'surface_finish', 'minor', 'Slight cutter scallop mark on underside apron', 'rework')`,
        [tenantId, insInl.rows[0].id]
      );
    }

    // Stage 2: Midline QC
    const midCheck = await client.query("SELECT id FROM qc_inspections WHERE tenant_id = $1 AND stage = 'midline'", [tenantId]);
    if (midCheck.rows.length === 0) {
      const insMid = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
           is_reinspection, status, approved_by, approved_at, created_at
         ) VALUES (
           $1, 'QC-MID-2026-0204', 'midline', $2, $3, $4,
           $5, 15, 13, 1, 1,
           false, 'approved', $6, NOW() - INTERVAL '6 days', NOW() - INTERVAL '6 days'
         ) RETURNING id`,
        [tenantId, order2Id, order2ItemId, product2Id, inspectorId, managerId]
      );
      const midId = insMid.rows[0].id;
      await client.query(
        `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
         VALUES ($1, $2, 4, 'DEF-POL-01', 'surface_finish', 'major', 'Orange peel and uneven sanding sealer sheen', 'rework'),
                ($1, $2, 11, 'DEF-STR-01', 'structural_integrity', 'critical', 'Severe grain split in load-bearing stretcher', 'scrap_reject')`,
        [tenantId, midId]
      );
    }

    // Stage 3: Final QC
    const finCheck = await client.query("SELECT id FROM qc_inspections WHERE tenant_id = $1 AND stage = 'final'", [tenantId]);
    let finalInspId: string;
    if (finCheck.rows.length === 0) {
      const insFin = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, inspection_number, stage, order_id, order_item_id, product_id,
           inspector_id, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
           is_reinspection, status, approved_by, approved_at, created_at
         ) VALUES (
           $1, 'QC-FIN-2026-0301', 'final', $2, $3, $4,
           $5, 30, 26, 3, 1,
           false, 'approved', $6, NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days'
         ) RETURNING id`,
        [tenantId, order1Id, order1ItemId, product1Id, inspectorId, managerId]
      );
      finalInspId = insFin.rows[0].id;
      await client.query(
        `INSERT INTO qc_defects (tenant_id, inspection_id, piece_number, defect_code, defect_category, severity, description, action_recommended)
         VALUES ($1, $2, 7, 'DEF-PKG-01', 'packaging_labeling', 'minor', 'Barcode shipping mark scuffed and unreadable', 'rework'),
                ($1, $2, 18, 'DEF-DIM-01', 'dimensional_tolerance', 'major', 'Tabletop length exceeded +2.8mm (out of tolerance)', 'rework'),
                ($1, $2, 29, 'DEF-WRP-01', 'structural_integrity', 'critical', 'Excessive diagonal warping exceeding 4mm wobble', 'scrap_reject')`,
        [tenantId, finalInspId]
      );
    } else {
      finalInspId = finCheck.rows[0].id;
    }

    // 7. Clearance & Shipment
    const clCheck = await client.query("SELECT id FROM qc_dispatch_clearances WHERE tenant_id = $1", [tenantId]);
    if (clCheck.rows.length === 0) {
      const insCl = await client.query(
        `INSERT INTO qc_dispatch_clearances (
           tenant_id, clearance_number, inspection_id, order_id, order_item_id, product_id,
           approved_by, cleared_quantity, dispatched_quantity, status, packaging_verified, labeling_verified, customer_requirements_verified, notes
         ) VALUES (
           $1, 'DSP-2026-0038', $2, $3, $4, $5,
           $6, 26, 16, 'partially_dispatched', true, true, true,
           'Approved for dispatch fulfillment. 10 units remain available on certificate.'
         ) RETURNING id`,
        [tenantId, finalInspId, order1Id, order1ItemId, product1Id, managerId]
      );
      const clearanceId = insCl.rows[0].id;

      await client.query(
        `INSERT INTO qc_dispatch_shipments (
           tenant_id, clearance_id, shipment_number, waybill_or_tracking, carrier_name,
           quantity_shipped, destination_address, dispatched_by, notes
         ) VALUES (
           $1, $2, 'SHP-2026-0038', 'WB-8921092', 'Blue Dart Global Freight',
           16, 'Stockholm Central Distribution Bay, Port of Stockholm', $3,
           '16 units palletized with reinforced edge guards and barcode shipping markings.'
         )`,
        [tenantId, clearanceId, managerId]
      );
    }

    // 8. Rework Order & Rejection
    const rwCheck = await client.query("SELECT id FROM rework_orders WHERE tenant_id = $1", [tenantId]);
    if (rwCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO rework_orders (
           tenant_id, rework_number, original_inspection_id, order_id, order_item_id, product_id,
           piece_number, defect_category, defect_description, affected_quantity, severity,
           rework_status, assigned_to_user_id, target_completion_date
         ) VALUES (
           $1, 'RW-2026-0045', $2, $3, $4, $5,
           18, 'dimensional_tolerance', 'Tabletop length exceeded +2.8mm (out of tolerance)', 1, 'major',
           'open', $6, NOW() - INTERVAL '1 day'
         )`,
        [tenantId, finalInspId, order1Id, order1ItemId, product1Id, inspectorId]
      );
    }

    const rejCheck = await client.query("SELECT id FROM qc_rejections WHERE tenant_id = $1", [tenantId]);
    if (rejCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO qc_rejections (
           tenant_id, rejection_number, inspection_id, order_id, order_item_id, product_id,
           quantity, reason, severity, disposition_status
         ) VALUES (
           $1, 'REJ-2026-0019', $2, $3, $4, $5,
           1, 'Excessive diagonal warping exceeding 4mm wobble', 'critical', 'pending_disposition'
         )`,
        [tenantId, finalInspId, order1Id, order1ItemId, product1Id]
      );
    }

    await client.query("COMMIT;");
    console.log("Seeding visual dataset completed successfully.");
  } catch (err) {
    await client.query("ROLLBACK;");
    console.error("Seeding error:", err);
    throw err;
  } finally {
    client.release();
  }
}

async function captureM9() {
  await seedM9VisualData();

  console.log("=== Launching Edge Headless to Capture Milestone 9 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--window-size=1440,900"],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  try {
    // 1. Authenticate as Eleanor Vance (QA Manager)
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

    // 2. Switch to Reports & Analytics tab
    console.log("Switching to Reports & Analytics tab...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => b.textContent && b.textContent.includes("Reports & Analytics"));
      if (btn) btn.click();
    });
    await new Promise((r) => setTimeout(r, 2000));

    // SCREENSHOT 1: Executive Quality Dashboard & KPI Cards
    console.log("Capturing 1: m9_executive_dashboard.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_executive_dashboard.png"),
      fullPage: false,
    });

    // SCREENSHOT 2: QC Stage Performance Matrix
    console.log("Capturing 2: m9_stage_metrics_comparison.png...");
    // Scroll down to Stage Matrix
    await page.evaluate(() => {
      window.scrollBy(0, 450);
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_stage_metrics_comparison.png"),
      fullPage: false,
    });

    // SCREENSHOT 3: Defect Pareto Analysis & Inspector Accountability
    console.log("Capturing 3: m9_defect_pareto_inspector.png...");
    await page.evaluate(() => {
      window.scrollBy(0, 450);
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_defect_pareto_inspector.png"),
      fullPage: false,
    });

    // SCREENSHOT 4: Filtered Inspection Records Audit Log
    console.log("Capturing 4: m9_inspection_records_filter.png...");
    await page.evaluate(() => {
      window.scrollBy(0, 500);
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_inspection_records_filter.png"),
      fullPage: false,
    });

    // SCREENSHOT 5: Printable / PDF Quality Audit Certificate Preview Modal
    console.log("Capturing 5: m9_printable_audit_certificate.png...");
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const printBtn = buttons.find((b) => b.textContent && b.textContent.includes("Print Audit Certificate"));
      if (printBtn) printBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_printable_audit_certificate.png"),
      fullPage: false,
    });

    // SCREENSHOT 6: Mobile Viewport
    console.log("Capturing 6: m9_reporting_mobile.png...");
    // Close print modal first
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const closeBtn = buttons.find((b) => b.querySelector("svg") && !b.textContent);
      if (closeBtn) closeBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m9_reporting_mobile.png"),
      fullPage: false,
    });

    console.log("=== All 6 Milestone 9 Screenshots successfully captured! ===");
  } catch (err) {
    console.error("Screenshot capture error:", err);
    throw err;
  } finally {
    await browser.close();
    await adminPool.end();
  }
}

captureM9().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
