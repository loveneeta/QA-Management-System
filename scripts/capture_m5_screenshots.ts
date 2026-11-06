import puppeteer from "puppeteer-core";
import path from "path";

const ARTIFACT_DIR = "C:\\Users\\Machine28\\.gemini\\antigravity\\brain\\cc12d84a-58b3-416a-a1a5-37725f262c2e";
const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

async function captureM5() {
  console.log("=== Launching Edge Headless to Capture Milestone 5 Screenshots ===");
  const browser = await puppeteer.launch({
    executablePath: EDGE_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--use-fake-ui-for-media-stream"],
  });

  const page = await browser.newPage();

  // 1. Authenticate as Amit Kumar (QA Inspector) for Noble Crafts
  console.log("Authenticating as QA Inspector via API...");
  await page.goto("http://localhost:3000/login", { waitUntil: "networkidle0" });
  await page.evaluate(async () => {
    await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "inspector@noblecrafts.com",
        password: "Password123!",
      }),
    });
  });

  // 2. Open Inline QC Tab and launch workspace
  console.log("Opening Inline QC Workspace...");
  await page.setViewport({ width: 1360, height: 900, isMobile: false });
  await page.goto("http://localhost:3000/qc/inline", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 1500));

  // Click Inspect/View to open workspace modal
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const inspectBtn = btns.find((b) => b.textContent?.trim() === "Inspect" || b.textContent?.trim() === "View");
    inspectBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1500));

  // 3. Open Live In-App Camera Capture Modal
  console.log("Opening Live In-App Camera Modal...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const camBtn = btns.find((b) => b.textContent?.includes("Take Photo"));
    camBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1500));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m5_camera_capture_viewfinder.png") });

  // 4. Capture Photo to display burned watermark preview
  console.log("Capturing photo to preview burned watermark overlay...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const captureBtn = btns.find((b) => b.textContent?.includes("Capture Photo"));
    captureBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m5_camera_captured_preview.png") });

  // 5. Upload Evidence and open Evidence Security Viewer Modal
  console.log("Uploading evidence to secure storage...");
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const uploadBtn = btns.find((b) => b.textContent?.includes("Upload Secure Evidence"));
    uploadBtn?.click();
  });
  await new Promise((r) => setTimeout(r, 2000));

  // Open the newly captured evidence item thumbnail
  console.log("Opening Evidence Security Viewer Modal...");
  await page.evaluate(() => {
    const thumbnails = document.querySelectorAll("img[alt='Evidence thumbnail']");
    if (thumbnails.length > 0) {
      (thumbnails[0] as HTMLElement).click();
    }
  });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m5_evidence_viewer_metadata.png") });

  // 6. Mobile Evidence View
  console.log("Capturing M5 Mobile View...");
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.screenshot({ path: path.join(ARTIFACT_DIR, "m5_evidence_mobile.png") });

  await browser.close();
  console.log("=== All Milestone 5 Screenshots Successfully Captured ===");
}

captureM5().catch((err) => {
  console.error("M5 Screenshot capture failed:", err);
  process.exit(1);
});
