import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function captureM4() {
  console.log("=== Launching Edge Headless to Capture Milestone 4 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage();

  // 1. Authenticate as Vikram Mehta (QA Manager)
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

  // 2. Desktop Inline QC Dashboard Tab
  console.log("Capturing M4 Desktop Inline QC Dashboard Screen...");
  await page.setViewport({ width: 1360, height: 900, isMobile: false });
  await page.goto("http://localhost:3000/qc/inline", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m4_inline_qc_dashboard_desktop.png") });

  // 3. Open 5-Piece Inspection Workspace Modal
  console.log("Opening 5-Piece Inspection Workspace Modal...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const inspectBtn = btns.find((b) => b.textContent?.trim() === "Inspect" || b.textContent?.trim() === "View");
    inspectBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m4_inspection_workspace_desktop.png") });

  // 4. Open QA Manager Clearance Gate Dialog
  console.log("Opening QA Manager Clearance Dialog...");
  // Close workspace first
  await page.evaluate(() => {
    const closeBtns = Array.from(document.querySelectorAll("button"));
    const closeBtn = closeBtns.find((b) => b.textContent?.trim() === "Close");
    closeBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 800));

  // Click Review & Clear
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const reviewBtn = btns.find((b) => b.textContent?.includes("Review & Clear"));
    reviewBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m4_manager_approval_desktop.png") });

  // 5. Mobile Inline QC Screen
  console.log("Capturing M4 Mobile Responsive View...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.goto("http://localhost:3000/qc/inline", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m4_inline_qc_mobile.png") });

  await browser.close();
  console.log("=== All Milestone 4 Screenshots Successfully Captured ===");
}

captureM4().catch((err) => {
  console.error("M4 Screenshot capture failed:", err);
  process.exit(1);
});
