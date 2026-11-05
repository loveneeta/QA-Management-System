import fs from "fs/promises";
import path from "path";
import crypto from "crypto";

const STORAGE_ROOT = path.join(process.cwd(), "storage");

export interface StoredFileMetadata {
  fileName: string;
  fileUrl: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Checksum: string;
}

/**
 * Save a binary buffer or base64 data to private local tenant storage
 */
export async function saveTenantFile(params: {
  tenantId: string;
  subfolder: string;
  fileName: string;
  buffer: Buffer;
  mimeType: string;
}): Promise<StoredFileMetadata> {
  const { tenantId, subfolder, fileName, buffer, mimeType } = params;

  // Sanitize path to prevent directory traversal
  const safeSubfolder = path.basename(subfolder);
  const safeFileName = path.basename(fileName);
  const tenantDir = path.join(STORAGE_ROOT, safeSubfolder, tenantId);

  await fs.mkdir(tenantDir, { recursive: true });

  const filePath = path.join(tenantDir, safeFileName);
  await fs.writeFile(filePath, buffer);

  const sha256Checksum = crypto.createHash("sha256").update(buffer).digest("hex");
  const fileSizeBytes = buffer.length;
  const fileUrl = `/storage/${safeSubfolder}/${tenantId}/${safeFileName}`;

  return {
    fileName: safeFileName,
    fileUrl,
    fileSizeBytes,
    mimeType,
    sha256Checksum,
  };
}

/**
 * Read a file from private local tenant storage
 */
export async function getTenantFile(params: {
  tenantId: string;
  subfolder: string;
  fileName: string;
}): Promise<{ buffer: Buffer; sha256Checksum: string } | null> {
  const { tenantId, subfolder, fileName } = params;
  const safeSubfolder = path.basename(subfolder);
  const safeFileName = path.basename(fileName);
  const filePath = path.join(STORAGE_ROOT, safeSubfolder, tenantId, safeFileName);

  try {
    const buffer = await fs.readFile(filePath);
    const sha256Checksum = crypto.createHash("sha256").update(buffer).digest("hex");
    return { buffer, sha256Checksum };
  } catch {
    return null;
  }
}
