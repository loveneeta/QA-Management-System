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

export class InMemoryRateLimiter {
  private store: Map<string, ClientBucket> = new Map();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    // Run periodic cleanup every 5 minutes to avoid memory leaks
    if (typeof setInterval !== "undefined") {
      this.cleanupInterval = setInterval(() => this.cleanup(), 5 * 60 * 1000);
      if (this.cleanupInterval.unref) {
        this.cleanupInterval.unref();
      }
    }
  }

  public check(key: string, config: RateLimitConfig): RateLimitResult {
    const now = Date.now();
    const windowStart = now - config.windowMs;

    let bucket = this.store.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      this.store.set(key, bucket);
    }

    // Filter out timestamps outside the sliding window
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

    // Record this request
    bucket.timestamps.push(now);

    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - bucket.timestamps.length),
      reset: Math.ceil((now + config.windowMs) / 1000),
    };
  }

  public reset(key?: string) {
    if (key) {
      this.store.delete(key);
    } else {
      this.store.clear();
    }
  }

  public getStats() {
    return {
      activeBuckets: this.store.size,
      totalTrackedIPs: this.store.size,
    };
  }

  private cleanup() {
    const now = Date.now();
    const maxWindow = 15 * 60 * 1000;
    for (const [key, bucket] of this.store.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < maxWindow);
      if (bucket.timestamps.length === 0) {
        this.store.delete(key);
      }
    }
  }
}

// Global singleton rate limiter instance
export const rateLimiter = new InMemoryRateLimiter();

// Tiered rate limit definitions
export const RATE_LIMIT_TIERS: Record<string, RateLimitConfig> = {
  auth: { windowMs: 60 * 1000, max: 10 }, // 10 attempts per minute
  upload: { windowMs: 60 * 1000, max: 30 }, // 30 uploads per minute
  export: { windowMs: 60 * 1000, max: 20 }, // 20 export requests per minute
  api: { windowMs: 60 * 1000, max: 120 }, // 120 general requests per minute
};

export function getTierForPath(pathname: string): string {
  if (pathname.startsWith("/api/auth/login") || pathname.startsWith("/api/auth/reset-password")) {
    return "auth";
  }
  if (pathname.includes("/evidence/upload")) {
    return "upload";
  }
  if (pathname.includes("/export")) {
    return "export";
  }
  return "api";
}
