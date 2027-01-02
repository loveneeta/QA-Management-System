import fs from "fs/promises";
import path from "path";
import os from "os";
import crypto from "crypto";

export interface StoredFileMetadata {
  fileName: string;
  fileUrl: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Checksum: string;
  provider: "local" | "s3" | "r2";
}

export interface StorageFileResult {
  buffer: Buffer;
  sha256Checksum: string;
  mimeType?: string;
}

export interface IStorageProvider {
  readonly providerType: "local" | "s3" | "r2";

  saveFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
    buffer: Buffer;
    mimeType: string;
  }): Promise<StoredFileMetadata>;

  getFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<StorageFileResult | null>;

  deleteFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// 1. Local Disk Storage Provider (Dev / Test / Self-Hosted)
// ---------------------------------------------------------------------------

const isServerless = process.env.VERCEL === "1" || !!process.env.AWS_LAMBDA_FUNCTION_NAME || !!process.env.LAMBDA_TASK_ROOT;
const LOCAL_STORAGE_ROOT = isServerless ? path.join(os.tmpdir(), "storage") : path.join(process.cwd(), "storage");

function sanitizeSubfolder(subfolder: string): string {
  const parts = String(subfolder || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment && segment !== "." && segment !== ".." && /^[a-zA-Z0-9._-]+$/.test(segment));
  return parts.length > 0 ? parts.join("/") : "misc";
}

export class LocalStorageProvider implements IStorageProvider {
  readonly providerType = "local" as const;
  private rootDir: string;

  constructor(customRootDir?: string) {
    this.rootDir = customRootDir || LOCAL_STORAGE_ROOT;
  }

  async saveFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
    buffer: Buffer;
    mimeType: string;
  }): Promise<StoredFileMetadata> {
    const { tenantId, subfolder, fileName, buffer, mimeType } = params;

    const safeSubfolder = sanitizeSubfolder(subfolder);
    const safeFileName = path.basename(fileName);
    const tenantDir = path.join(this.rootDir, safeSubfolder, tenantId);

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
      provider: "local",
    };
  }

  async getFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<StorageFileResult | null> {
    const { tenantId, subfolder, fileName } = params;
    const safeSubfolder = sanitizeSubfolder(subfolder);
    const safeFileName = path.basename(fileName);
    const filePath = path.join(this.rootDir, safeSubfolder, tenantId, safeFileName);

    try {
      const buffer = await fs.readFile(filePath);
      const sha256Checksum = crypto.createHash("sha256").update(buffer).digest("hex");
      return { buffer, sha256Checksum };
    } catch {
      // Backward compatibility for legacy files written before nested subfolders were preserved
      const legacySubfolder = path.basename(safeSubfolder);
      if (legacySubfolder !== safeSubfolder) {
        try {
          const legacyPath = path.join(this.rootDir, legacySubfolder, tenantId, safeFileName);
          const buffer = await fs.readFile(legacyPath);
          const sha256Checksum = crypto.createHash("sha256").update(buffer).digest("hex");
          return { buffer, sha256Checksum };
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  async deleteFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<boolean> {
    const { tenantId, subfolder, fileName } = params;
    const safeSubfolder = sanitizeSubfolder(subfolder);
    const safeFileName = path.basename(fileName);
    const filePath = path.join(this.rootDir, safeSubfolder, tenantId, safeFileName);

    try {
      await fs.unlink(filePath);
      return true;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        const legacySubfolder = path.basename(safeSubfolder);
        if (legacySubfolder !== safeSubfolder) {
          try {
            await fs.unlink(path.join(this.rootDir, legacySubfolder, tenantId, safeFileName));
          } catch (legacyErr: unknown) {
            if ((legacyErr as NodeJS.ErrnoException).code !== "ENOENT") {
              return false;
            }
          }
        }
        return true; // Idempotent delete
      }
      return false;
    }
  }
}

// ---------------------------------------------------------------------------
// 2. S3-Compatible & Cloudflare R2 Storage Provider (Production)
// ---------------------------------------------------------------------------

export interface S3CompatibleConfig {
  bucket: string;
  region?: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
  providerType?: "s3" | "r2";
  customFetch?: typeof fetch;
}

export class S3CompatibleStorageProvider implements IStorageProvider {
  readonly providerType: "s3" | "r2";
  private bucket: string;
  private region: string;
  private endpoint: string;
  private accessKeyId: string;
  private secretAccessKey: string;
  private forcePathStyle: boolean;
  private fetchFn: typeof fetch;

  constructor(config: S3CompatibleConfig) {
    if (!config.bucket) throw new Error("S3CompatibleStorageProvider: 'bucket' is required.");
    if (!config.accessKeyId) throw new Error("S3CompatibleStorageProvider: 'accessKeyId' is required.");
    if (!config.secretAccessKey) throw new Error("S3CompatibleStorageProvider: 'secretAccessKey' is required.");

    this.providerType = config.providerType || (config.endpoint?.includes("r2.cloudflarestorage.com") ? "r2" : "s3");
    this.bucket = config.bucket;
    this.region = config.region || (this.providerType === "r2" ? "auto" : "us-east-1");
    this.accessKeyId = config.accessKeyId;
    this.secretAccessKey = config.secretAccessKey;
    this.fetchFn = config.customFetch || globalThis.fetch;

    if (config.endpoint) {
      this.endpoint = config.endpoint.replace(/\/+$/, "");
      this.forcePathStyle = config.forcePathStyle !== undefined ? config.forcePathStyle : true;
    } else {
      this.endpoint = `https://s3.${this.region}.amazonaws.com`;
      this.forcePathStyle = config.forcePathStyle !== undefined ? config.forcePathStyle : false;
    }
  }

  private buildKey(tenantId: string, subfolder: string, fileName: string): string {
    const safeSubfolder = sanitizeSubfolder(subfolder);
    const safeFileName = path.basename(fileName);
    return `tenants/${tenantId}/${safeSubfolder}/${safeFileName}`;
  }

  private uriEncode(str: string, encodeSlash = false): string {
    let result = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str.charAt(i);
      if (
        (ch >= "A" && ch <= "Z") ||
        (ch >= "a" && ch <= "z") ||
        (ch >= "0" && ch <= "9") ||
        ch === "_" ||
        ch === "-" ||
        ch === "~" ||
        ch === "."
      ) {
        result += ch;
      } else if (ch === "/" && !encodeSlash) {
        result += "/";
      } else {
        const hex = ch.charCodeAt(0).toString(16).toUpperCase();
        result += "%" + (hex.length === 1 ? "0" : "") + hex;
      }
    }
    return result;
  }

  private hmac(key: Buffer | string, data: string): Buffer {
    return crypto.createHmac("sha256", key).update(data, "utf8").digest();
  }

  private sha256Hex(data: Buffer | string): string {
    return crypto.createHash("sha256").update(data).digest("hex");
  }

  private getSignatureKey(dateStamp: string): Buffer {
    const kDate = this.hmac("AWS4" + this.secretAccessKey, dateStamp);
    const kRegion = this.hmac(kDate, this.region);
    const kService = this.hmac(kRegion, "s3");
    return this.hmac(kService, "aws4_request");
  }

  private signRequest(params: {
    method: "PUT" | "GET" | "DELETE" | "HEAD";
    path: string;
    headers: Record<string, string>;
    bodySha256: string;
    host: string;
  }): { headers: Record<string, string>; canonicalUrl: string } {
    const { method, path: reqPath, headers, bodySha256, host } = params;

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.substring(0, 8);

    const mergedHeaders: Record<string, string> = {
      ...headers,
      host,
      "x-amz-date": amzDate,
      "x-amz-content-sha256": bodySha256,
    };

    // Canonical headers
    const sortedHeaderKeys = Object.keys(mergedHeaders)
      .map((k) => k.toLowerCase())
      .sort();

    let canonicalHeadersStr = "";
    for (const key of sortedHeaderKeys) {
      canonicalHeadersStr += `${key}:${mergedHeaders[key].trim()}\n`;
    }
    const signedHeaders = sortedHeaderKeys.join(";");

    const canonicalUri = this.uriEncode(reqPath, false);
    const canonicalQueryString = "";

    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQueryString,
      canonicalHeadersStr,
      signedHeaders,
      bodySha256,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      this.sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = this.getSignatureKey(dateStamp);
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

    const authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return {
      headers: {
        ...mergedHeaders,
        authorization,
      },
      canonicalUrl: `${this.endpoint}${reqPath}`,
    };
  }

  private resolveUrlAndPath(objectKey: string): { url: string; host: string; reqPath: string } {
    const urlObj = new URL(this.endpoint);
    let host = urlObj.host;
    let reqPath: string;

    if (this.forcePathStyle) {
      reqPath = `/${this.bucket}/${objectKey}`;
    } else {
      host = `${this.bucket}.${urlObj.host}`;
      reqPath = `/${objectKey}`;
    }

    const scheme = urlObj.protocol;
    const url = `${scheme}//${host}${reqPath}`;
    return { url, host, reqPath };
  }

  async saveFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
    buffer: Buffer;
    mimeType: string;
  }): Promise<StoredFileMetadata> {
    const { tenantId, subfolder, fileName, buffer, mimeType } = params;
    const safeFileName = path.basename(fileName);
    const objectKey = this.buildKey(tenantId, subfolder, safeFileName);
    const bodySha256 = this.sha256Hex(buffer);

    const { host, reqPath } = this.resolveUrlAndPath(objectKey);

    const reqHeaders: Record<string, string> = {
      "content-type": mimeType,
      "content-length": buffer.length.toString(),
    };

    const signed = this.signRequest({
      method: "PUT",
      path: reqPath,
      headers: reqHeaders,
      bodySha256,
      host,
    });

    const targetUrl = `${new URL(this.endpoint).protocol}//${host}${reqPath}`;

    const res = await this.fetchFn(targetUrl, {
      method: "PUT",
      headers: signed.headers,
      body: new Uint8Array(buffer),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`S3CompatibleStorageProvider PUT failed [${res.status}]: ${errText || res.statusText}`);
    }

    const fileUrl = `s3://${this.bucket}/${objectKey}`;

    return {
      fileName: safeFileName,
      fileUrl,
      fileSizeBytes: buffer.length,
      mimeType,
      sha256Checksum: bodySha256,
      provider: this.providerType,
    };
  }

  async getFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<StorageFileResult | null> {
    const { tenantId, subfolder, fileName } = params;
    const safeFileName = path.basename(fileName);
    const objectKey = this.buildKey(tenantId, subfolder, safeFileName);
    const bodySha256 = this.sha256Hex("");

    const { host, reqPath } = this.resolveUrlAndPath(objectKey);

    const signed = this.signRequest({
      method: "GET",
      path: reqPath,
      headers: {},
      bodySha256,
      host,
    });

    const targetUrl = `${new URL(this.endpoint).protocol}//${host}${reqPath}`;

    const res = await this.fetchFn(targetUrl, {
      method: "GET",
      headers: signed.headers,
    });

    if (res.status === 404) {
      return null;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`S3CompatibleStorageProvider GET failed [${res.status}]: ${errText || res.statusText}`);
    }

    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const sha256Checksum = this.sha256Hex(buffer);
    const mimeType = res.headers.get("content-type") || undefined;

    return { buffer, sha256Checksum, mimeType };
  }

  async deleteFile(params: {
    tenantId: string;
    subfolder: string;
    fileName: string;
  }): Promise<boolean> {
    const { tenantId, subfolder, fileName } = params;
    const safeFileName = path.basename(fileName);
    const objectKey = this.buildKey(tenantId, subfolder, safeFileName);
    const bodySha256 = this.sha256Hex("");

    const { host, reqPath } = this.resolveUrlAndPath(objectKey);

    const signed = this.signRequest({
      method: "DELETE",
      path: reqPath,
      headers: {},
      bodySha256,
      host,
    });

    const targetUrl = `${new URL(this.endpoint).protocol}//${host}${reqPath}`;

    const res = await this.fetchFn(targetUrl, {
      method: "DELETE",
      headers: signed.headers,
    });

    if (res.status === 204 || res.status === 200 || res.status === 404) {
      return true;
    }

    return false;
  }
}

// ---------------------------------------------------------------------------
// 3. Provider Factory and Security Guardrails
// ---------------------------------------------------------------------------

let activeProviderOverride: IStorageProvider | null = null;

export function setStorageProviderForTesting(provider: IStorageProvider | null): void {
  activeProviderOverride = provider;
}

export function getStorageProvider(): IStorageProvider {
  if (activeProviderOverride) {
    return activeProviderOverride;
  }

  const providerType = (process.env.STORAGE_PROVIDER || "").toLowerCase().trim();
  const bucket = process.env.S3_BUCKET || process.env.AWS_S3_BUCKET || process.env.R2_BUCKET;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
  const endpoint = process.env.S3_ENDPOINT || process.env.AWS_ENDPOINT_URL_S3 || process.env.R2_ENDPOINT;
  const region = process.env.S3_REGION || process.env.AWS_REGION || (providerType === "r2" ? "auto" : undefined);

  const isCloudConfigured = Boolean(bucket && accessKeyId && secretAccessKey);

  // FAIL-CLOSED SECURITY CHECK FOR PRODUCTION:
  // Ephemeral local storage is strictly prohibited in production.
  const isProduction = process.env.NODE_ENV === "production" || process.env.APP_ENV === "production";
  if (isProduction) {
    if (providerType !== "s3" && providerType !== "r2") {
      throw new Error(
        "SECURITY_CONFIGURATION_ERROR: Production requires STORAGE_PROVIDER=s3 or STORAGE_PROVIDER=r2. Local and implicit storage are disabled."
      );
    }
    if (!isCloudConfigured) {
      throw new Error(
        "STORAGE_CONFIG_ERROR: Production object storage credentials are incomplete. Configure bucket, access key, and secret key."
      );
    }
    if (providerType === "r2" && !endpoint) {
      throw new Error("STORAGE_CONFIG_ERROR: R2_ENDPOINT is required for Cloudflare R2.");
    }
  }

  if (providerType === "s3" || providerType === "r2" || isCloudConfigured) {
    if (!bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        `STORAGE_CONFIG_ERROR: Storage provider is set to '${providerType || "s3"}', but required credentials are missing.`
      );
    }
    return new S3CompatibleStorageProvider({
      bucket,
      region,
      endpoint,
      accessKeyId,
      secretAccessKey,
      providerType: providerType === "r2" ? "r2" : "s3",
    });
  }

  // Local storage is permitted only outside production.
  if (isProduction) {
    throw new Error("SECURITY_CONFIGURATION_ERROR: Refusing non-persistent local storage in production.");
  }
  return new LocalStorageProvider();
}

// ---------------------------------------------------------------------------
// 4. Delegating Convenience APIs for Backward Compatibility
// ---------------------------------------------------------------------------

export async function saveTenantFile(params: {
  tenantId: string;
  subfolder: string;
  fileName: string;
  buffer: Buffer;
  mimeType: string;
}): Promise<StoredFileMetadata> {
  const provider = getStorageProvider();
  return provider.saveFile(params);
}

export async function getTenantFile(params: {
  tenantId: string;
  subfolder: string;
  fileName: string;
}): Promise<StorageFileResult | null> {
  const provider = getStorageProvider();
  const res = await provider.getFile(params);
  if (res) return res;

  // Do not read a second, untracked copy from local disk when cloud storage is active.
  return null;
}

export async function deleteTenantFile(params: {
  tenantId: string;
  subfolder: string;
  fileName: string;
}): Promise<boolean> {
  const provider = getStorageProvider();
  return provider.deleteFile(params);
}
