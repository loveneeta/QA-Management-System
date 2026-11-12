import crypto from "crypto";
import path from "path";
import fs from "fs/promises";
import { saveTenantFile, deleteTenantFile } from "@/lib/storage";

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
  watermarkedImageBase64?: string | null;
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
  fileName: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Original: string;
  sha256Watermarked: string;
  deviceCapturedAt: Date;
  serverReceivedAt: Date;
  watermarkTextBurned: string;
}

/**
 * Clean base64 data URL prefix (e.g. "data:image/jpeg;base64,")
 */
function parseBase64Buffer(dataUri: string): { buffer: Buffer; mimeType: string } {
  const matches = dataUri.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
  if (matches) {
    const mimeType = matches[1];
    const buffer = Buffer.from(matches[2], "base64");
    return { buffer, mimeType };
  }
  // Raw base64 string
  const buffer = Buffer.from(dataUri, "base64");
  return { buffer, mimeType: "image/jpeg" };
}

/**
 * Process, hash, and persist dual-copy evidence (original + watermarked) to private tenant storage
 */
export async function processAndSaveEvidence(
  params: EvidenceUploadParams
): Promise<StoredEvidenceResult> {
  const evidenceId = crypto.randomUUID();
  const serverReceivedAt = new Date();

  // 1. Decode Original Image
  const { buffer: origBuffer, mimeType } = parseBase64Buffer(params.originalImageBase64);
  const sha256Original = crypto.createHash("sha256").update(origBuffer).digest("hex");

  // 2. Decode or derive Watermarked Image
  let wmBuffer: Buffer;
  if (params.watermarkedImageBase64) {
    wmBuffer = parseBase64Buffer(params.watermarkedImageBase64).buffer;
  } else {
    // If no separate watermarked copy provided, use original buffer
    wmBuffer = origBuffer;
  }
  const sha256Watermarked = crypto.createHash("sha256").update(wmBuffer).digest("hex");

  // 3. Construct Authoritative Watermark String
  const watermarkTextBurned = [
    `COMPANY: ${params.companyName.toUpperCase()}`,
    `WATERMARK: [${params.companyWatermark || "CONFIDENTIAL QA"}]`,
    `ORDER: ${params.orderNumber} | SKU: ${params.sku}`,
    `INSPECTION: ${params.inspectionNumber}`,
    params.pieceNumber ? `PIECE #${params.pieceNumber}` : null,
    params.defectCode ? `DEFECT: ${params.defectCode}` : null,
    `INSPECTOR: ${params.inspectorName}`,
    `DEVICE TIME: ${new Date(params.deviceCapturedAt).toISOString()}`,
    `SERVER TIMESTAMP (AUTHORITATIVE): ${serverReceivedAt.toISOString()}`,
    `EVIDENCE ID: ${evidenceId}`,
    `SHA256: ${sha256Original.slice(0, 16)}...`,
  ]
    .filter(Boolean)
    .join(" | ");

  // 4. Save to Private Local Tenant Storage
  const safeBaseName = params.fileName
    ? path.basename(params.fileName).replace(/\.[^/.]+$/, "")
    : `evidence_${Date.now()}`;

  const origFileName = `orig_${evidenceId}_${safeBaseName}.jpg`;
  const wmFileName = `wm_${evidenceId}_${safeBaseName}.jpg`;

  const subfolder = `evidence/${params.inspectionId}`;

  let origStored;
  let wmStored;
  try {
    origStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: origFileName,
      buffer: origBuffer,
      mimeType,
    });
    wmStored = await saveTenantFile({
      tenantId: params.tenantId,
      subfolder,
      fileName: wmFileName,
      buffer: wmBuffer,
      mimeType,
    });
  } catch (storageErr) {
    // Atomic rollback to prevent orphaned storage objects
    if (origStored) {
      await deleteTenantFile({
        tenantId: params.tenantId,
        subfolder,
        fileName: origFileName,
      }).catch(() => {});
    }
    throw storageErr;
  }

  return {
    id: evidenceId,
    originalFilePath: origStored.fileUrl,
    watermarkedFilePath: wmStored.fileUrl,
    fileName: `${safeBaseName}.jpg`,
    fileSizeBytes: origBuffer.length,
    mimeType,
    sha256Original,
    sha256Watermarked,
    deviceCapturedAt: new Date(params.deviceCapturedAt),
    serverReceivedAt,
    watermarkTextBurned,
  };
}
