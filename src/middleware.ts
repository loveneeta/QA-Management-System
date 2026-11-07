import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { rateLimiter, RATE_LIMIT_TIERS, getTierForPath } from "./lib/security/rateLimiter";
import { SECURITY_HEADERS } from "./lib/security/headers";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Skip static assets and internal next routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/static") ||
    pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }

  // Handle API Rate Limiting
  if (pathname.startsWith("/api")) {
    // Health and readiness endpoints are exempted from tight rate limiting for k8s/monitoring probes
    if (pathname === "/api/health" || pathname === "/api/ready") {
      const response = NextResponse.next();
      for (const header of SECURITY_HEADERS) {
        response.headers.set(header.key, header.value);
      }
      return response;
    }

    const forwarded = request.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip") || "127.0.0.1";
    const tierName = getTierForPath(pathname);
    const tierConfig = RATE_LIMIT_TIERS[tierName] || RATE_LIMIT_TIERS.api;
    const rateKey = `${tierName}:${ip}`;

    const limitResult = rateLimiter.check(rateKey, tierConfig);

    if (!limitResult.allowed) {
      const response = NextResponse.json(
        {
          error: "Too Many Requests",
          message: `Rate limit exceeded for ${tierName} tier. Please retry after ${limitResult.retryAfter} seconds.`,
          retryAfter: limitResult.retryAfter,
        },
        { status: 429 }
      );

      response.headers.set("Retry-After", String(limitResult.retryAfter));
      response.headers.set("X-RateLimit-Limit", String(limitResult.limit));
      response.headers.set("X-RateLimit-Remaining", "0");
      response.headers.set("X-RateLimit-Reset", String(limitResult.reset));

      for (const header of SECURITY_HEADERS) {
        response.headers.set(header.key, header.value);
      }
      return response;
    }

    const response = NextResponse.next();
    response.headers.set("X-RateLimit-Limit", String(limitResult.limit));
    response.headers.set("X-RateLimit-Remaining", String(limitResult.remaining));
    response.headers.set("X-RateLimit-Reset", String(limitResult.reset));

    for (const header of SECURITY_HEADERS) {
      response.headers.set(header.key, header.value);
    }
    return response;
  }

  // Non-API pages get security headers
  const response = NextResponse.next();
  for (const header of SECURITY_HEADERS) {
    response.headers.set(header.key, header.value);
  }
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
