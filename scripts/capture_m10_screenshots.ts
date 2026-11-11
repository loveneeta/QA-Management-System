import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function captureM10Screenshots() {
  console.log("=== Launching Edge Headless to Capture Milestone 10 Screenshots ===");

  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--window-size=1440,900"],
    defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  try {
    // 1. Authenticate via fetch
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
    await new Promise((r) => setTimeout(r, 2500));

    // 2. Switch to Production Launch tab
    console.log("Switching to Production Launch tab...");
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const launchBtn = buttons.find((b) => b.innerText && b.innerText.includes("Production Launch"));
      if (launchBtn) {
        launchBtn.click();
      }
    });

    await new Promise((r) => setTimeout(r, 2000));

    // SCREENSHOT 1: Production Launch Center & Verification Gates
    console.log("Capturing 1: m10_production_launch_center.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m10_production_launch_center.png"),
      fullPage: false,
    });

    // SCREENSHOT 2: Rate Limiting & Telemetry
    console.log("Capturing 2: m10_rate_limiting_telemetry.png...");
    await page.evaluate(() => {
      window.scrollBy(0, 500);
    });
    await new Promise((r) => setTimeout(r, 1000));
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m10_rate_limiting_telemetry.png"),
      fullPage: false,
    });

    // SCREENSHOT 3: Digital Release Sign-Off Certificate Modal
    console.log("Triggering Release Sign-Off and capturing Certificate Modal...");
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await new Promise((r) => setTimeout(r, 1000));

    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const signBtn = buttons.find((b) => b.innerText && b.innerText.includes("Sign & Authorize Production Release"));
      if (signBtn) {
        signBtn.click();
      }
    });

    await new Promise((r) => setTimeout(r, 2000));

    console.log("Capturing 3: m10_release_signoff_certificate.png...");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m10_release_signoff_certificate.png"),
      fullPage: false,
    });

    // Dismiss modal
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const dismissBtn = buttons.find((b) => b.innerText && b.innerText.includes("Dismiss"));
      if (dismissBtn) dismissBtn.click();
    });
    await new Promise((r) => setTimeout(r, 500));

    // SCREENSHOT 4: Mobile Responsive Launch Center
    console.log("Capturing 4: m10_launch_mobile.png...");
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
    await page.goto("http://localhost:3000/", { waitUntil: "networkidle0" });
    await new Promise((r) => setTimeout(r, 1500));

    // Open mobile menu
    await page.evaluate(() => {
      const headerBtns = Array.from(document.querySelectorAll("header button"));
      if (headerBtns[0]) (headerBtns[0] as HTMLElement).click();
    });
    await new Promise((r) => setTimeout(r, 500));

    // Click Production Launch mobile button
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const mLaunch = buttons.find((b) => b.innerText && b.innerText.includes("Production Launch"));
      if (mLaunch) mLaunch.click();
    });
    await new Promise((r) => setTimeout(r, 1500));

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m10_launch_mobile.png"),
      fullPage: false,
    });

    console.log("=== All 4 Milestone 10 Screenshots successfully captured! ===");
  } finally {
    await browser.close();
  }
}

captureM10Screenshots()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Screenshot capture failed:", err);
    process.exit(1);
  });
