import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function captureM2() {
  console.log("=== Launching Edge Headless to Capture Milestone 2 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage();

  // 1. Authenticate as Noble Admin
  console.log("Authenticating as Noble Crafts Admin via API...");
  await page.goto("http://localhost:3000/login", { waitUntil: "networkidle0" });
  await page.evaluate(async () => {
    await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@noblecrafts.com",
        password: "Password123!",
      }),
    });
  });

  // 2. Desktop Team Management Tab
  console.log("Capturing M2 Desktop Team Management Screen...");
  await page.setViewport({ width: 1360, height: 900, isMobile: false });
  await page.goto("http://localhost:3000/team", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m2_team_management_desktop.png") });

  // 3. Desktop Invite Personnel Modal
  console.log("Opening Invite Modal and Capturing...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const target = btns.find((b) => b.textContent?.includes("Invite Member"));
    target?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m2_invite_modal_desktop.png") });

  // 4. Desktop Company Settings & Watermark Preview
  console.log("Capturing M2 Company Profile & Watermark Preview...");
  await page.goto("http://localhost:3000/settings/company", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m2_company_branding_desktop.png") });

  // 5. Desktop Factory Floors & Departments Hierarchy
  console.log("Capturing M2 Factory Floors & Departments...");
  await page.goto("http://localhost:3000/floors", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m2_floors_hierarchy_desktop.png") });

  // 6. Mobile Team Management View
  console.log("Capturing M2 Mobile Team Screen...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.goto("http://localhost:3000/team", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m2_team_management_mobile.png") });

  await browser.close();
  console.log("=== All Milestone 2 Screenshots Successfully Captured ===");
}

captureM2().catch((err) => {
  console.error("M2 Screenshot capture failed:", err);
  process.exit(1);
});
