export interface RateLimitConfig {
  windowMs: number;
  max: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  reset: number; // Unix timestamp in seconds
  retryAfter?: number; // seconds until reset
}

interface ClientBucket {
  timestamps: number[];
}

/**
 * Edge-compatible In-Memory Rate Limiter for Next.js Routing Middleware.
 * Pure TypeScript, zero external dependencies, zero Node.js built-ins.
 * Lazy memory management without background timers for serverless/edge environments.
 */
export class EdgeRateLimiter {
  private store: Map<string, ClientBucket> = new Map();
  private lastCleanup: number = Date.now();

  public check(key: string, config: RateLimitConfig): RateLimitResult {
    const now = Date.now();
    const windowStart = now - config.windowMs;

    // Periodic lazy cleanup of expired keys every 60 seconds
    if (now - this.lastCleanup > 60000 || this.store.size > 2000) {
      this.lazyCleanup(now);
    }

    let bucket = this.store.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      this.store.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

    const limit = config.max;
    const count = bucket.timestamps.length;
    const remaining = Math.max(0, limit - count);
    const oldestTimestamp = bucket.timestamps[0] || now;
    const resetTime = Math.ceil((oldestTimestamp + config.windowMs) / 1000);

    if (count >= limit) {
      const retryAfter = Math.max(1, Math.ceil((oldestTimestamp + config.windowMs - now) / 1000));
      return {
        allowed: false,
        limit,
        remaining: 0,
        reset: resetTime,
        retryAfter,
      };
    }

    bucket.timestamps.push(now);

    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - bucket.timestamps.length),
      reset: Math.ceil((now + config.windowMs) / 1000),
    };
  }

  public reset(key?: string): void {
    if (key) {
      this.store.delete(key);
    } else {
      this.store.clear();
    }
  }

  public getStats() {
    return {
      backend: "edge_in_memory",
      activeBuckets: this.store.size,
      totalTrackedIPs: this.store.size,
    };
  }

  private lazyCleanup(now: number): void {
    this.lastCleanup = now;
    const maxWindow = 15 * 60 * 1000;
    for (const [key, bucket] of this.store.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < maxWindow);
      if (bucket.timestamps.length === 0) {
        this.store.delete(key);
      }
    }
  }
}

// Global Edge-compatible in-memory rate limiter instance for Next.js Routing Middleware
export const edgeRateLimiter = new EdgeRateLimiter();

// Tiered rate limit definitions
export const RATE_LIMIT_TIERS: Record<string, RateLimitConfig> = {
  auth: { windowMs: 60 * 1000, max: 10 }, // 10 attempts per minute
  upload: { windowMs: 60 * 1000, max: 30 }, // 30 uploads per minute
  export: { windowMs: 60 * 1000, max: 20 }, // 20 export requests per minute
  api: { windowMs: 60 * 1000, max: 120 }, // 120 general requests per minute for one person
  media: { windowMs: 60 * 1000, max: 600 }, // pictures and drawings; one list can show dozens
  shared: { windowMs: 60 * 1000, max: 600 }, // everyone behind one address, so a factory on one connection is not locked out
};

export function getTierForPath(pathname: string): string {
  if (pathname.startsWith("/api/auth/login") || pathname.startsWith("/api/auth/reset-password")) {
    return "auth";
  }
  if (pathname.includes("/evidence/upload")) {
    return "upload";
  }
  if (/^\/api\/products\/[^/]+\/(photo|drawings\/[^/]+\/view)$/.test(pathname) || /\/evidence\/[^/]+\/view$/.test(pathname)) {
    return "media";
  }
  if (pathname.includes("/export")) {
    return "export";
  }
  return "api";
}
