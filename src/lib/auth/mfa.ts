import crypto from "crypto";
import { authenticator } from "otplib";
import QRCode from "qrcode";

const ENCRYPTION_PREFIX = "enc:v1:";

function getMfaEncryptionKey(): Buffer {
  const secret = process.env.SESSION_SIGNING_KEY || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SECURITY_VIOLATION: SESSION_SIGNING_KEY or SESSION_SECRET (>=32 chars) is required for MFA secret encryption."
    );
  }
  return crypto.createHash("sha256").update(`mfa-key:${secret}`).digest();
}

export function encryptMfaSecret(plainSecret: string): string {
  const key = getMfaEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plainSecret, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENCRYPTION_PREFIX}${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptMfaSecret(storedSecret: string): string {
  if (!storedSecret) return "";
  if (!storedSecret.startsWith(ENCRYPTION_PREFIX)) {
    // Legacy plaintext secret support for backward compatibility with pre-M16 test records
    return storedSecret;
  }
  const rest = storedSecret.slice(ENCRYPTION_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 3) {
    throw new Error("Corrupted encrypted MFA secret.");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getMfaEncryptionKey();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function generateMfaSecret(): string {
  return authenticator.generateSecret();
}

export function generateMfaQrCodeUri(email: string, secret: string): string {
  const serviceName = "QA Management System";
  return authenticator.keyuri(email, serviceName, secret);
}

export async function generateQrCodeDataUrl(otpAuthUri: string): Promise<string> {
  return await QRCode.toDataURL(otpAuthUri);
}

export function verifyMfaToken(token: string, storedOrPlainSecret: string): boolean {
  if (!token || !storedOrPlainSecret) return false;
  try {
    const plain = decryptMfaSecret(storedOrPlainSecret);
    return authenticator.verify({ token: token.replace(/\s+/g, ""), secret: plain });
  } catch {
    return false;
  }
}

export function generateRecoveryCodes(count = 10): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString("hex").toUpperCase();
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return codes;
}

export function hashRecoveryCode(code: string): string {
  const key = getMfaEncryptionKey();
  const normalized = code.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return crypto.createHmac("sha256", key).update(`mfa-recovery:${normalized}`).digest("hex");
}

export function verifyRecoveryCodeHash(code: string, expectedHash: string): boolean {
  const candidate = Buffer.from(hashRecoveryCode(code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}
