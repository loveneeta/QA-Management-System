import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { edgeRateLimiter, RATE_LIMIT_TIERS, getTierForPath } from "./lib/security/edgeRateLimiter";
import { SECURITY_HEADERS } from "./lib/security/headers";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Skip static assets and internal next routes
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/static") ||
    pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }

  // Handle API Rate Limiting & CSRF Protection
  if (pathname.startsWith("/api")) {
    // Health and readiness endpoints are exempted from tight rate limiting for k8s/monitoring probes
    if (pathname === "/api/health" || pathname === "/api/ready") {
      const response = NextResponse.next();
      for (const header of SECURITY_HEADERS) {
        response.headers.set(header.key, header.value);
      }
      return response;
    }

    // CSRF Protection on cookie-authenticated mutation endpoints
    const method = request.method.toUpperCase();
    const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    const hasSessionCookie = request.cookies.has("qa_session");

    if (isMutation && hasSessionCookie) {
      const origin = request.headers.get("origin");
      const referer = request.headers.get("referer");
      const host = request.headers.get("host") || request.headers.get("x-forwarded-host");

      let validOrigin = false;
      if (origin) {
        try {
          const originHost = new URL(origin).host;
          validOrigin = originHost === host;
        } catch {
          validOrigin = false;
        }
      } else if (referer) {
        try {
          const refererHost = new URL(referer).host;
          validOrigin = refererHost === host;
        } catch {
          validOrigin = false;
        }
      } else {
        // Disallow cross-site mutation without origin/referer
        validOrigin = false;
      }

      if (!validOrigin) {
        const csrfResponse = NextResponse.json(
          {
            error: "Forbidden",
            message: "Cross-Site Request Forgery (CSRF) protection: Origin verification failed.",
          },
          { status: 403 }
        );
        for (const header of SECURITY_HEADERS) {
          csrfResponse.headers.set(header.key, header.value);
        }
        return csrfResponse;
      }
    }

    const forwarded = request.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : request.headers.get("x-real-ip") || "127.0.0.1";
    const isLoopback = ip === "127.0.0.1" || ip === "::1";
    const tierName = getTierForPath(pathname);
    const baseConfig = RATE_LIMIT_TIERS[tierName] || RATE_LIMIT_TIERS.api;
    const tierConfig = isLoopback ? { ...baseConfig, max: Math.max(baseConfig.max, 500) } : baseConfig;
    const rateKey = `${tierName}:${ip}`;

    const limitResult = await edgeRateLimiter.check(rateKey, tierConfig);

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

  // Non-API pages get route protection and security headers
  const hasSessionCookie = request.cookies.has("qa_session");
  const isLoginPage = pathname === "/login";

  if (!hasSessionCookie && !isLoginPage) {
    const loginUrl = new URL("/login", request.url);
    const redirectResponse = NextResponse.redirect(loginUrl);
    for (const header of SECURITY_HEADERS) {
      redirectResponse.headers.set(header.key, header.value);
    }
    return redirectResponse;
  }

  if (hasSessionCookie && isLoginPage) {
    const homeUrl = new URL("/", request.url);
    const redirectResponse = NextResponse.redirect(homeUrl);
    for (const header of SECURITY_HEADERS) {
      redirectResponse.headers.set(header.key, header.value);
    }
    return redirectResponse;
  }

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
