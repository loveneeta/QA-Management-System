import puppeteer from "puppeteer-core";
import path from "path";
import { adminPool } from "../src/db";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function seedDataForScreenshots() {
  console.log("Seeding sample rework and rejection for Noble Crafts...");
  const client = await adminPool.connect();
  try {
    const compRes = await client.query("SELECT id FROM companies WHERE code = 'NOBLE'");
    if (compRes.rows.length === 0) return;
    const tenantId = compRes.rows[0].id;

    const inspRes = await client.query("SELECT id, order_id, order_item_id, product_id, department_id, inspector_id FROM qc_inspections WHERE tenant_id = $1 LIMIT 1", [tenantId]);
    if (inspRes.rows.length === 0) return;
    const insp = inspRes.rows[0];

    // Check if rework order exists
    const rwCheck = await client.query("SELECT id FROM rework_orders WHERE tenant_id = $1", [tenantId]);
    let rwId: string;
    if (rwCheck.rows.length === 0) {
      const rwInsert = await client.query(
        `INSERT INTO rework_orders (
          tenant_id, rework_number, original_inspection_id, order_id, order_item_id,
          product_id, piece_number, defect_category, defect_description, defect_location,
          affected_quantity, severity, department_id, rework_status, rework_notes,
          assigned_to_user_id, assigned_date, target_completion_date
        ) VALUES (
          $1, 'RW-2026-0001', $2, $3, $4,
          $5, 4, 'Surface Finish', 'Lacquer bubbling and orange peel texture on top bevel', 'Top Right Bevel',
          1, 'major', $6, 'in_progress', 'Sand down polyurethane clearcoat and re-apply satin finish',
          $7, NOW(), NOW() + INTERVAL '2 days'
        ) RETURNING id`,
        [tenantId, insp.id, insp.order_id, insp.order_item_id, insp.product_id, insp.department_id, insp.inspector_id]
      );
      rwId = rwInsert.rows[0].id;

      await client.query(
        `INSERT INTO rework_events (tenant_id, rework_order_id, from_status, to_status, actor_id, action, notes)
         VALUES ($1, $2, NULL, 'open', $3, 'created', 'Rework order initialized from Inline QC defect'),
                ($1, $2, 'open', 'assigned', $3, 'craftsman_assigned', 'Assigned to Master Carpenter for refinishing'),
                ($1, $2, 'assigned', 'in_progress', $3, 'work_started', 'Bevel sanded down to base oak substrate')`,
        [tenantId, rwId, insp.inspector_id]
      );
    } else {
      rwId = rwCheck.rows[0].id;
    }

    // Check if rejection exists
    const rejCheck = await client.query("SELECT id FROM qc_rejections WHERE tenant_id = $1", [tenantId]);
    if (rejCheck.rows.length === 0) {
      await client.query(
        `INSERT INTO qc_rejections (
          tenant_id, rejection_number, inspection_id, order_id, order_item_id,
          product_id, quantity, reason, severity, disposition_status
        ) VALUES (
          $1, 'REJ-2026-0001', $2, $3, $4,
          $5, 1, 'Deep longitudinal grain rupture through load-bearing leg mortise joint', 'critical', 'pending_disposition'
        )`,
        [tenantId, insp.id, insp.order_id, insp.order_item_id, insp.product_id]
      );
    }

    console.log("Seeding completed successfully.");
  } catch (e) {
    console.error("Seeding error:", e);
  } finally {
    client.release();
  }
}

async function captureM6() {
  await seedDataForScreenshots();

  console.log("=== Launching Edge Headless to Capture Milestone 6 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage();

  // 1. Authenticate as QA Manager for Noble Crafts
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

  // 2. Open Rework & Rejection Dashboard
  console.log("Navigating to Dashboard and switching to Rework tab...");
  await page.setViewport({ width: 1400, height: 900, isMobile: false });
  await page.goto("http://localhost:3000/", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));

  // Click on "Rework & Rejections" sidebar item
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const reworkNav = btns.find((b) => b.textContent?.includes("Rework & Rejections"));
    reworkNav?.click();
  });
  await new Promise((r) => setTimeout(r, 1500));

  // Screenshot 1: Rework Dashboard
  console.log("Capturing Screenshot 1: Rework Orders Dashboard...");
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m6_rework_orders_dashboard.png") });

  // Screenshot 2: Rework Detail Drawer (Click Manage on first order)
  console.log("Opening Rework Order detail drawer...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const manageBtn = btns.find((b) => b.textContent?.includes("Manage"));
    manageBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1500));

  console.log("Capturing Screenshot 2: Rework Detail & Lifecycle Drawer...");
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m6_rework_detail_lifecycle.png") });

  // Close drawer
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const closeBtn = btns.find((b) => b.textContent?.includes("Close Drawer"));
    closeBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 800));

  // Screenshot 3: Scrap & Rejection Register with Disposition Modal
  console.log("Switching to Rejections tab and opening disposition modal...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const rejTab = btns.find((b) => b.textContent?.includes("Rejections"));
    rejTab?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));

  // Click Authorize Disposition
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const authBtn = btns.find((b) => b.textContent?.includes("Authorize Disposition"));
    authBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1000));

  console.log("Capturing Screenshot 3: Rejection Register with Disposition Modal...");
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m6_rejection_register_disposition.png") });

  // Close modal
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const cancelBtn = btns.find((b) => b.textContent?.includes("Cancel"));
    cancelBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 800));

  // Screenshot 4: Mobile Responsive View
  console.log("Switching to mobile viewport...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const allTab = btns.find((b) => b.textContent?.includes("All Active Reworks"));
    allTab?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));

  console.log("Capturing Screenshot 4: Mobile View of Rework Module...");
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m6_rework_mobile.png") });

  await browser.close();
  console.log("=== All Milestone 6 screenshots captured successfully! ===");
  process.exit(0);
}

captureM6().catch((e) => {
  console.error("Screenshot capture failed:", e);
  process.exit(1);
});
