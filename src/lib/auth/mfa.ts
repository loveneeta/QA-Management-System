import { authenticator } from "otplib";
import QRCode from "qrcode";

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

export function verifyMfaToken(token: string, secret: string): boolean {
  if (!token || !secret) return false;
  return authenticator.verify({ token, secret });
}
