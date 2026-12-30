import crypto from "node:crypto";
import sharp from "sharp";
import { getTenantFile, saveTenantFile } from "@/lib/storage";

/** Each company's logo is one PNG in its own storage folder. */
const FILE = { subfolder: "branding", fileName: "logo.png" };

/** Saves the logo and returns the address to keep on the company. The version makes browsers fetch a changed logo. */
export async function saveLogo(tenantId: string, image: Buffer): Promise<string> {
  const buffer = await sharp(image, { limitInputPixels: 40_000_000 }).rotate().trim().resize({ width: 800, height: 400, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  await saveTenantFile({ tenantId, ...FILE, buffer, mimeType: "image/png" });
  return `/api/company/logo?v=${crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 12)}`;
}

export async function readLogo(tenantId: string): Promise<Buffer | null> {
  try { return (await getTenantFile({ tenantId, ...FILE }))?.buffer || null; } catch { return null; }
}
