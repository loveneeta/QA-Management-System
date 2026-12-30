import type { NextRequest } from "next/server";

/**
 * The address put into QR codes and links. On a development computer that is the address the person is using right now,
 * because a phone cannot open "localhost". A real server always uses its configured address, never one sent by the visitor.
 */
export function siteUrl(req: NextRequest): string {
  const configured = process.env.APP_BASE_URL;
  if (process.env.NODE_ENV === "production" || (configured && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(configured))) return configured || req.nextUrl.origin;
  const host = req.headers.get("host");
  return host && /^[\w.:[\]-]+$/.test(host) ? `${req.headers.get("x-forwarded-proto") === "https" ? "https" : "http"}://${host}` : configured || req.nextUrl.origin;
}
