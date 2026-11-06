import puppeteer from "puppeteer-core";
import path from "path";
import { adminPool } from "../src/db";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function seedDataForScreenshots() {
  console.log("Seeding sample Midline QC, sampling rules & polishing sequence for Noble Crafts...");
  const client = await adminPool.connect();
  try {
    const compRes = await client.query("SELECT id FROM companies WHERE code = 'NOBLE'");
    if (compRes.rows.length === 0) return;
    const tenantId = compRes.rows[0].id;

    // Check user
    const userRes = await client.query("SELECT id FROM users WHERE email = 'admin@noble.com' LIMIT 1");
    const userId = userRes.rows[0]?.id;

    // Check product & order
    const prodRes = await client.query("SELECT id FROM products WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    const productId = prodRes.rows[0]?.id;

    const ordRes = await client.query("SELECT id FROM production_orders WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    const orderId = ordRes.rows[0]?.id;

    const itemRes = await client.query("SELECT id FROM production_order_items WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    const orderItemId = itemRes.rows[0]?.id;

    // 1. Sampling Rules
    const rCheck = await client.query("SELECT id FROM qc_sampling_rules WHERE tenant_id = $1", [tenantId]);
    let defaultRuleId = rCheck.rows[0]?.id;
    if (rCheck.rows.length === 0) {
      const r1 = await client.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, percentage, is_default, description
         ) VALUES ($1, 'midline', 'Standard 10% Production Sampling', 'percentage', 10.00, true, 'Standard PRD 7.3 sampling rule for midline assembly & polishing checks')
         RETURNING id`,
        [tenantId]
      );
      defaultRuleId = r1.rows[0].id;

      await client.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, fixed_quantity, is_default, description
         ) VALUES ($1, 'midline', 'Fixed 8-Piece Audit Rule', 'fixed_quantity', 8, false, 'Fixed 8 units sampled per production batch')`,
        [tenantId]
      );

      await client.query(
        `INSERT INTO qc_sampling_rules (
           tenant_id, stage, name, rule_type, batch_sample_size, is_default, description
         ) VALUES ($1, 'midline', 'Batch Lot Sampling (15 pcs)', 'batch', 15, false, '15 pieces sampled per manufacturing lot')`,
        [tenantId]
      );
    }

    // 2. Polishing Sequences
    const pCheck = await client.query("SELECT id FROM qc_polishing_sequences WHERE tenant_id = $1", [tenantId]);
    if (pCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO qc_polishing_sequences (
           tenant_id, product_id, step_number, step_name, process_type, grit_or_material,
           cure_time_hours, inspection_criteria, is_mandatory
         ) VALUES 
         ($1, $2, 1, 'Initial Surface Leveling', 'sanding', '120 Grit Silicon Carbide', 0, 'Surface flat, cutter marks removed', true),
         ($1, $2, 2, 'Grain Filling & Sealer', 'sealing', 'NC Sanding Sealer', 2.5, 'Grain fully sealed, zero pinholes or dry spots', true),
         ($1, $2, 3, 'Intermediate De-nibbing Buffing', 'buffing', '400 Grit Abrasive Pad', 0, 'Silky uniform touch, de-nibbed dust nibs', true),
         ($1, $2, 4, 'Polyurethane Satin Topcoat', 'coating', '2-Pack PU Clear Satin', 6.0, '20% satin sheen, uniform depth, zero orange peel', true)`,
        [tenantId, productId]
      );
    }

    // 3. Midline Inspections
    const inspCheck = await client.query("SELECT id FROM qc_inspections WHERE tenant_id = $1 AND stage = 'midline'", [tenantId]);
    if (inspCheck.rows.length === 0 && orderId && orderItemId && productId) {
      const inspInsert = await client.query(
        `INSERT INTO qc_inspections (
           tenant_id, stage, order_id, order_item_id, product_id, inspector_id,
           inspection_number, status, inspected_quantity, accepted_quantity, rework_quantity, rejected_quantity,
           sampling_rule_type, sampling_rule_id, production_progress_pct, notes
         ) VALUES (
           $1, 'midline', $2, $3, $4, $5,
           'QC-MID-2026-0001', 'in_progress', 10, 8, 1, 1,
           'percentage', $6, 50, 'Midline assembly and surface finishing inspection protocol'
         ) RETURNING id`,
        [tenantId, orderId, orderItemId, productId, userId, defaultRuleId]
      );
      const inspId = inspInsert.rows[0].id;

      // Insert line items for pieces 1 to 10
      const items = [
        { name: "Length Dimension", type: "measurement", nominal: 2000, tol: 2.0, unit: "mm" },
        { name: "Width Dimension", type: "measurement", nominal: 1000, tol: 2.0, unit: "mm" },
        { name: "Height Dimension", type: "measurement", nominal: 760, tol: 2.0, unit: "mm" },
        { name: "Mortise & Tenon Joint Fit", type: "checklist" },
        { name: "Polishing Step 1: Initial Sanding (120 Grit)", type: "checklist" },
        { name: "Polishing Step 2: Grain Filling & Sealer (2.5hr cure)", type: "checklist" },
        { name: "Polishing Step 3: Intermediate Buffing (400 Grit)", type: "checklist" },
        { name: "Polishing Step 4: PU Satin Topcoat", type: "checklist" },
      ];

      for (let p = 1; p <= 10; p++) {
        for (const it of items) {
          await client.query(
            `INSERT INTO qc_inspection_items (
               tenant_id, inspection_id, piece_number, item_name, item_type,
               result, nominal_value, tolerance_mm, unit
             ) VALUES ($1, $2, $3, $4, $5, 'pass', $6, $7, $8)`,
            [tenantId, inspId, p, it.name, it.type, it.nominal || null, it.tol || null, it.unit || "mm"]
          );
        }
      }

      // Add defect on piece 3
      await client.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category,
           severity, description, action_recommended, cad_x, cad_y
         ) VALUES (
           $1, $2, 3, 'FIN-01', 'Finishing & Polishing',
           'major', 'Orange peel and uneven sanding sealer on top apron face',
           'rework', 42.0, 68.5
         )`,
        [tenantId, inspId]
      );

      // Add scrap reject on piece 7
      await client.query(
        `INSERT INTO qc_defects (
           tenant_id, inspection_id, piece_number, defect_code, defect_category,
           severity, description, action_recommended, cad_x, cad_y
         ) VALUES (
           $1, $2, 7, 'FIN-03', 'Finishing & Polishing',
           'critical', 'Deep substrate blister and delamination across topcoat surface',
           'scrap_reject', 70.1, 24.3
         )`,
        [tenantId, inspId]
      );
    }

    console.log("Seeding Midline QC completed successfully.");
  } catch (e) {
    console.error("Seeding error:", e);
  } finally {
    client.release();
  }
}

async function captureM7() {
  await seedDataForScreenshots();

  console.log("=== Launching Edge Headless to Capture Milestone 7 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--window-size=1440,900"],
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  try {
    // 1. Login via API fetch and navigate to /
    console.log("Authenticating as QA Manager via API...");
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

    // Click Midline QC tab
    console.log("Switching to Midline QC tab...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const midlineBtn = buttons.find((b) => b.textContent && b.textContent.includes("Midline QC"));
      if (midlineBtn) midlineBtn.click();
    });

    await new Promise((r) => setTimeout(r, 2000));

    // Screenshot 1: Midline QC Dashboard Overview
    console.log("Capturing 1: m7_midline_qc_dashboard.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m7_midline_qc_dashboard.png"),
      fullPage: false,
    });

    // Screenshot 2: Sampling Rules Tab
    console.log("Capturing 2: m7_sampling_rules_config.png...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const rulesBtn = buttons.find((b) => b.textContent && b.textContent.includes("Sampling Rules"));
      if (rulesBtn) rulesBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m7_sampling_rules_config.png"),
      fullPage: false,
    });

    // Screenshot 3: Polishing Sequences Tab
    console.log("Capturing 3: m7_polishing_sequences.png...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const polishBtn = buttons.find((b) => b.textContent && b.textContent.includes("Polishing Sequences"));
      if (polishBtn) polishBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m7_polishing_sequences.png"),
      fullPage: false,
    });

    // Switch back to Inspections tab and open workspace
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const inspTab = buttons.find((b) => b.textContent && b.textContent.includes("Inspection Register"));
      if (inspTab) inspTab.click();
    });
    await new Promise((r) => setTimeout(r, 1500));

    // Open Workspace
    console.log("Opening Midline QC Workspace modal...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const wsBtn = buttons.find((b) => b.textContent && b.textContent.includes("Workspace"));
      if (wsBtn) wsBtn.click();
    });
    await new Promise((r) => setTimeout(r, 2000));

    // Screenshot 4: Midline Inspection Workspace
    console.log("Capturing 4: m7_inspection_workspace.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m7_inspection_workspace.png"),
      fullPage: false,
    });

    // Screenshot 5: Mobile Viewport
    console.log("Capturing 5: m7_midline_mobile.png...");
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    // Close modal first
    await page.evaluate(() => {
      const closeButtons = Array.from(document.querySelectorAll("button"));
      const xBtn = closeButtons.find((b) => b.innerHTML.includes("<svg") && b.closest(".bg-qa-navy"));
      if (xBtn) xBtn.click();
    });
    await new Promise((r) => setTimeout(r, 1500));

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m7_midline_mobile.png"),
      fullPage: false,
    });

    console.log("=== All 5 Milestone 7 Screenshots Captured Successfully! ===");
  } catch (err) {
    console.error("Error capturing screenshots:", err);
  } finally {
    await browser.close();
    await adminPool.end();
    process.exit(0);
  }
}

captureM7();
