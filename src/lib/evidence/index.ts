import crypto from "crypto";
import path from "path";
import sharp, { type Metadata } from "sharp";
import { saveTenantFile, deleteTenantFile } from "@/lib/storage";

export const EVIDENCE_MAX_BYTES = parseInt(process.env.EVIDENCE_MAX_BYTES || String(10 * 1024 * 1024), 10); // 10 MB default
export const EVIDENCE_MAX_DIMENSION = parseInt(process.env.EVIDENCE_MAX_DIMENSION || "6000", 10);
export const EVIDENCE_MAX_PIXELS = parseInt(process.env.EVIDENCE_MAX_PIXELS || String(24_000_000), 10); // 24 MP

const ALLOWED_FORMATS = new Map<string, { mime: string; ext: string }>([
  ["jpeg", { mime: "image/jpeg", ext: "jpg" }],
  ["png", { mime: "image/png", ext: "png" }],
  ["webp", { mime: "image/webp", ext: "webp" }],
]);

export class EvidenceValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "EvidenceValidationError";
    this.status = status;
  }
}

export interface EvidenceUploadParams {
  tenantId: string;
  inspectionId: string;
  orderId?: string | null;
  orderItemId?: string | null;
  pieceNumber?: number | null;
  defectId?: string | null;
  inspectionItemId?: string | null;
  evidenceType?: string;
  originalImageBase64: string;
  watermarkedImageBase64?: string | null; // Ignored as untrusted; watermark is always burned server-side
  fileName?: string;
  deviceCapturedAt: string;
  createdBy: string;
  companyName: string;
  companyWatermark: string;
  orderNumber: string;
  sku: string;
  inspectionNumber: string;
  inspectorName: string;
  defectCode?: string | null;
  cameraMetadata?: Record<string, unknown>;
}

export interface StoredEvidenceResult {
  id: string;
  originalFilePath: string;
  watermarkedFilePath: string;
  derivativeFilePath: string;
  thumbnailFilePath: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  imageWidth: number;
  imageHeight: number;
  sha256Original: string;
  sha256Watermarked: string;
  sha256Derivative: string;
  deviceCapturedAt: Date;
  serverReceivedAt: Date;
  watermarkTextBurned: string;
  watermarkSource: "server";
}

function escapeXml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Strip optional data URI prefix without trusting declared MIME type.
 */
function decodeBase64Payload(dataUriOrBase64: string): Buffer {
  const trimmed = dataUriOrBase64.trim();
  const dataUriMatch = trimmed.match(/^data:([^;,]+);base64,(.+)$/i);
  const rawB64 = dataUriMatch ? dataUriMatch[2] : trimmed;

  if (!rawB64 || !/^[A-Za-z0-9+/=\s]+$/.test(rawB64)) {
    throw new EvidenceValidationError("Invalid base64 image payload.");
  }

  // Approximate decoded byte length before allocating full buffer
  const cleaned = rawB64.replace(/\s+/g, "");
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes > EVIDENCE_MAX_BYTES) {
    throw new EvidenceValidationError(
      `Image exceeds maximum allowed size of ${Math.round(EVIDENCE_MAX_BYTES / (1024 * 1024))} MB.`,
      413
    );
  }

  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length < 12) {
    throw new EvidenceValidationError("Image payload is too small or corrupted.");
  }
  if (buffer.length > EVIDENCE_MAX_BYTES) {
    throw new EvidenceValidationError(
      `Image exceeds maximum allowed size of ${Math.round(EVIDENCE_MAX_BYTES / (1024 * 1024))} MB.`,
      413
    );
  }

  return buffer;
}

/**
 * Strictly verify magic-byte file signatures (never trusts client MIME type).
 */
function detectMagicByteFormat(buf: Buffer): "jpeg" | "png" | "webp" | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

function buildWatermarkSvg(width: number, height: number, line1: string, line2: string): Buffer {
  const barHeight = Math.max(24, Math.min(72, Math.round(height * 0.14)));
  const fontSize = Math.max(8, Math.min(14, Math.round(barHeight * 0.28)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="${height - barHeight}" width="${width}" height="${barHeight}" fill="rgba(15,23,42,0.82)"/>
    <text x="10" y="${height - Math.round(barHeight * 0.55)}" fill="#e2e8f0" font-family="sans-serif" font-size="${fontSize}" font-weight="bold">${escapeXml(line1)}</text>
    <text x="10" y="${height - Math.round(barHeight * 0.18)}" fill="#38bdf8" font-family="monospace" font-size="${Math.max(7, fontSize - 2)}">${escapeXml(line2)}</text>
  </svg>`;
  return Buffer.from(svg);
}

/**
 * Validate, decode, hash, watermark server-side, generate WebP derivatives,
 * and persist original + watermarked + derivative + thumbnail to private tenant storage.
 *
 * NOTE ON AUTHENTICITY: Server-side validation proves file format integrity, pixel safety,
 * and tamper-evident hashing upon receipt. It cannot cryptographically prove a photo was
 * physically captured by a live camera without hardware-backed attestation (WebAuthn/C2PA).
 */
export async function processAndSaveEvidence(
  params: EvidenceUploadParams
): Promise<StoredEvidenceResult> {
  const evidenceId = crypto.randomUUID();
  const serverReceivedAt = new Date();

  // Reject explicitly simulated/synthetic metadata flags
  if (
    params.cameraMetadata &&
    (params.cameraMetadata.simulated === true || params.cameraMetadata.synthetic === true)
  ) {
    throw new EvidenceValidationError("Simulated or synthetic evidence is strictly rejected.");
  }

  // 1. Decode original buffer (ignores untrusted client MIME type)
  const origBuffer = decodeBase64Payload(params.originalImageBase64);

  // 2. Verify magic bytes
  const magicFormat = detectMagicByteFormat(origBuffer);
  if (!magicFormat) {
    throw new EvidenceValidationError(
      "Unsupported or invalid image signature. Allowed formats: JPEG, PNG, WebP.",
      415
    );
  }

  // 3. Actually decode image with sharp & enforce pixel/dimension decompression-bomb limits
  let metadata: Metadata;
  try {
    const inspector = sharp(origBuffer, {
      failOn: "error",
      limitInputPixels: EVIDENCE_MAX_PIXELS,
      sequentialRead: true,
    });
    metadata = await inspector.metadata();
    // Force full pixel decode to catch truncated/malformed/polyglot payloads
    await sharp(origBuffer, {
      failOn: "error",
      limitInputPixels: EVIDENCE_MAX_PIXELS,
    }).stats();
  } catch {
    throw new EvidenceValidationError(
      "Image decoding failed: file is corrupted, truncated, or exceeds pixel safety limits."
    );
  }

  const detectedFormat = metadata.format || "";
  const allowedSpec = ALLOWED_FORMATS.get(detectedFormat);
  if (!allowedSpec || detectedFormat !== magicFormat) {
    throw new EvidenceValidationError(
      "Image format mismatch between signature and decoded payload.",
      415
    );
  }

  const imageWidth = metadata.width || 0;
  const imageHeight = metadata.height || 0;
  if (
    imageWidth < 1 ||
    imageHeight < 1 ||
    imageWidth > EVIDENCE_MAX_DIMENSION ||
    imageHeight > EVIDENCE_MAX_DIMENSION ||
    imageWidth * imageHeight > EVIDENCE_MAX_PIXELS
  ) {
    throw new EvidenceValidationError(
      `Image dimensions (${imageWidth}x${imageHeight}) exceed allowed limits (max ${EVIDENCE_MAX_DIMENSION}px / ${EVIDENCE_MAX_PIXELS}px²).`
    );
  }

  const sha256Original = crypto.createHash("sha256").update(origBuffer).digest("hex");

  // 4. Construct authoritative server watermark string
  const safeDeviceDate = (() => {
    const d = new Date(params.deviceCapturedAt);
    return Number.isNaN(d.getTime()) ? serverReceivedAt : d;
  })();

  const watermarkTextBurned = [
    `COMPANY: ${params.companyName.toUpperCase()}`,
    `WATERMARK: [${params.companyWatermark || "CONFIDENTIAL QA"}]`,
    `ORDER: ${params.orderNumber} | SKU: ${params.sku}`,
    `INSPECTION: ${params.inspectionNumber}`,
    params.pieceNumber ? `PIECE #${params.pieceNumber}` : null,
    params.defectCode ? `DEFECT: ${params.defectCode}` : null,
    `INSPECTOR: ${params.inspectorName}`,
    `DEVICE TIME: ${safeDeviceDate.toISOString()}`,
    `SERVER TIMESTAMP (AUTHORITATIVE): ${serverReceivedAt.toISOString()}`,
    `EVIDENCE ID: ${evidenceId}`,
    `SHA256: ${sha256Original.slice(0, 16)}...`,
    `WATERMARK_SOURCE: SERVER`,
  ]
    .filter(Boolean)
    .join(" | ");

  // 5. Generate authoritative server-side watermarked image (never trusts client watermark)
  let wmBuffer: Buffer;
  let derivativeBuffer: Buffer;
  let thumbnailBuffer: Buffer;
  try {
    // Ensure reasonable canvas size for visible watermark bar on tiny images
    const wmWidth = Math.max(imageWidth, 1);
    const wmHeight = Math.max(imageHeight, 1);
    const overlayLine1 = `${params.companyName.toUpperCase()} | ${params.orderNumber} | ${params.sku}`;
    const overlayLine2 = `${params.inspectionNumber} | ${serverReceivedAt.toISOString()} | ${sha256Original.slice(0, 12)}`;
    const overlaySvg = buildWatermarkSvg(wmWidth, wmHeight, overlayLine1, overlayLine2);

    const baseSharp = sharp(origBuffer, { failOn: "error", limitInputPixels: EVIDENCE_MAX_PIXELS })
      .rotate()
      .composite([{ input: overlaySvg, gravity: "south" }]);

    if (detectedFormat === "png") {
      wmBuffer = await baseSharp.png({ compressionLevel: 6 }).toBuffer();
    } else if (detectedFormat === "webp") {
      wmBuffer = await baseSharp.webp({ quality: 88 }).toBuffer();
    } else {
      wmBuffer = await baseSharp.jpeg({ quality: 90 }).toBuffer();
    }

    // Optimised presentation derivative (max 1600px WebP, watermarked)
    derivativeBuffer = await sharp(wmBuffer, { limitInputPixels: EVIDENCE_MAX_PIXELS })
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();

    // Thumbnail derivative (max 400px WebP, watermarked)
    thumbnailBuffer = await sharp(wmBuffer, { limitInputPixels: EVIDENCE_MAX_PIXELS })
      .resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
  } catch {
    throw new EvidenceValidationError("Failed to generate server-side watermarked evidence derivatives.", 500);
  }

  const sha256Watermarked = crypto.createHash("sha256").update(wmBuffer).digest("hex");
  const sha256Derivative = crypto.createHash("sha256").update(derivativeBuffer).digest("hex");

  // 6. Safe filename & private tenant storage persistence with atomic rollback
  const rawBase = params.fileName
    ? path.basename(params.fileName).replace(/\.[^/.]+$/, "")
    : `evidence_${Date.now()}`;
  const safeBaseName = rawBase.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "evidence";

  const origFileName = `orig_${evidenceId}_${safeBaseName}.${allowedSpec.ext}`;
  const wmFileName = `wm_${evidenceId}_${safeBaseName}.${allowedSpec.ext}`;
  const drvFileName = `drv_${evidenceId}_${safeBaseName}.webp`;
  const thumbFileName = `thumb_${evidenceId}_${safeBaseName}.webp`;
  const subfolder = `evidence/${params.inspectionId}`;

  const savedFiles: string[] = [];
  try {
    const origStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: origFileName,
      buffer: origBuffer,
      mimeType: allowedSpec.mime,
    });
    savedFiles.push(origFileName);

    const wmStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: wmFileName,
      buffer: wmBuffer,
      mimeType: allowedSpec.mime,
    });
    savedFiles.push(wmFileName);

    const drvStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: drvFileName,
      buffer: derivativeBuffer,
      mimeType: "image/webp",
    });
    savedFiles.push(drvFileName);

    const thumbStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: thumbFileName,
      buffer: thumbnailBuffer,
      mimeType: "image/webp",
    });
    savedFiles.push(thumbFileName);

    return {
      id: evidenceId,
      originalFilePath: origStored.fileUrl,
      watermarkedFilePath: wmStored.fileUrl,
      derivativeFilePath: drvStored.fileUrl,
      thumbnailFilePath: thumbStored.fileUrl,
      fileName: `${safeBaseName}.${allowedSpec.ext}`,
      fileSizeBytes: origBuffer.length,
      mimeType: allowedSpec.mime,
      imageWidth,
      imageHeight,
      sha256Original,
      sha256Watermarked,
      sha256Derivative,
      deviceCapturedAt: safeDeviceDate,
      serverReceivedAt,
      watermarkTextBurned,
      watermarkSource: "server",
    };
  } catch (storageErr) {
    for (const f of savedFiles) {
      await deleteTenantFile({
        tenantId: params.tenantId,
        subfolder,
        fileName: f,
      }).catch(() => {});
    }
    throw storageErr;
  }
}
