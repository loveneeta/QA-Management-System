import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function captureM3() {
  console.log("=== Launching Edge Headless to Capture Milestone 3 Screenshots ===");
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

  // 2. Desktop Products & CAD Master Tab
  console.log("Capturing M3 Desktop Products & CAD Master Screen...");
  await page.setViewport({ width: 1360, height: 900, isMobile: false });
  await page.goto("http://localhost:3000/products", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m3_products_catalog_desktop.png") });

  // 3. Open CAD Drawer for the first product
  console.log("Opening CAD Drawings & Spec Sheet Drawer...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const cadBtn = btns.find((b) => b.textContent?.includes("CAD Specs"));
    cadBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1000));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m3_cad_drawer_desktop.png") });

  // 4. Desktop Production Orders Screen
  console.log("Capturing M3 Production Orders & Dispatch Schedules Screen...");
  await page.goto("http://localhost:3000/orders", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m3_production_orders_desktop.png") });

  // 5. Mobile Products Screen
  console.log("Capturing M3 Mobile Products View...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.goto("http://localhost:3000/products", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m3_products_mobile.png") });

  await browser.close();
  console.log("=== All Milestone 3 Screenshots Successfully Captured ===");
}

captureM3().catch((err) => {
  console.error("M3 Screenshot capture failed:", err);
  process.exit(1);
});
