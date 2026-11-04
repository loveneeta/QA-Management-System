import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function capture() {
  console.log("=== Launching Edge Headless to Capture UI Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  const page = await browser.newPage();

  // 1. Desktop Login Page
  console.log("Capturing Desktop Login Screen...");
  await page.setViewport({ width: 1280, height: 850 });
  await page.goto("http://localhost:3000/login", { waitUntil: "networkidle0" });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m1_login_desktop.png") });

  // 2. Mobile Login Page
  console.log("Capturing Mobile Login Screen...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m1_login_mobile.png") });

  // 3. Authenticate as Noble Admin via API and navigate
  console.log("Authenticating as Noble Crafts Admin...");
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

  await page.setViewport({ width: 1280, height: 850, isMobile: false });
  await page.goto("http://localhost:3000/", { waitUntil: "networkidle0" });
  await page.waitForSelector("#floors", { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 1000));

  // 4. Desktop Dashboard Shell
  console.log("Capturing Desktop Dashboard Shell...");
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m1_dashboard_desktop.png") });

  // 5. Mobile Dashboard Shell
  console.log("Capturing Mobile Dashboard Shell...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m1_dashboard_mobile.png") });

  // 6. Super Admin Tenant Switch Demonstration
  console.log("Authenticating as Super Admin to demonstrate Tenant Switch...");
  await page.evaluate(async () => {
    await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "superadmin@platform.internal",
        password: "SuperAdmin2026!",
      }),
    });
  });

  await page.setViewport({ width: 1280, height: 850, isMobile: false });
  await page.goto("http://localhost:3000/", { waitUntil: "networkidle0" });
  await page.waitForSelector("#floors", { timeout: 10000 });
  await new Promise((r) => setTimeout(r, 1000));

  // Switch to Heritage Woodworks in the tenant dropdown
  console.log("Switching active tenant in UI to Heritage Woodworks...");
  await page.select(
    "select",
    await page.$$eval("select option", (opts) => (opts[1] as HTMLOptionElement).value)
  );

  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m1_dashboard_switched_tenant.png") });

  await browser.close();
  console.log("=== All Screenshots Successfully Captured ===");
}

capture().catch((err) => {
  console.error("Screenshot capture failed:", err);
  process.exit(1);
});
