import { appPool } from "@/db";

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
 * In-Memory Rate Limiter (Used for unit testing and local failover)
 */
export class InMemoryRateLimiter {
  private store: Map<string, ClientBucket> = new Map();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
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

  public reset(key?: string) {
    if (key) {
      this.store.delete(key);
    } else {
      this.store.clear();
    }
  }

  public async cleanupExpired(): Promise<number> {
    this.cleanup();
    return 0;
  }

  public getStats() {
    return {
      backend: "in_memory",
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

/**
 * Shared Atomic PostgreSQL-backed Rate Limiter
 * Suitable for multi-instance cluster deployments behind load balancers.
 * Uses atomic PostgreSQL UPSERT with sliding expiration window.
 */
export class PostgresRateLimiter {
  private localFallback = new InMemoryRateLimiter();

  public async check(key: string, config: RateLimitConfig): Promise<RateLimitResult> {
    const now = Date.now();
    const windowStart = now - config.windowMs;

    try {
      const res = await appPool.query(
        `INSERT INTO rate_limit_entries (key, count, window_start_ms, expires_at)
         VALUES ($1, 1, $2::bigint, to_timestamp(($2::bigint + $3::bigint) / 1000.0))
         ON CONFLICT (key) DO UPDATE
         SET 
           count = CASE 
             WHEN rate_limit_entries.window_start_ms < $4::bigint THEN 1
             ELSE rate_limit_entries.count + 1 
           END,
           window_start_ms = CASE 
             WHEN rate_limit_entries.window_start_ms < $4::bigint THEN $2::bigint
             ELSE rate_limit_entries.window_start_ms 
           END,
           expires_at = to_timestamp(($2::bigint + $3::bigint) / 1000.0)
         RETURNING count, window_start_ms;`,
        [key, now, config.windowMs, windowStart]
      );

      const row = res.rows[0];
      const count = Number(row.count);
      const rowWindowStart = Number(row.window_start_ms);
      const limit = config.max;
      const allowed = count <= limit;
      const remaining = Math.max(0, limit - count);
      const resetTime = Math.ceil((rowWindowStart + config.windowMs) / 1000);
      const retryAfter = allowed
        ? undefined
        : Math.max(1, Math.ceil((rowWindowStart + config.windowMs - now) / 1000));

      return {
        allowed,
        limit,
        remaining,
        reset: resetTime,
        retryAfter,
      };
    } catch (error) {
      // Never fail silently: a broken query here once hid that limits were not shared.
      console.error("Rate limiter fell back to memory:", error instanceof Error ? error.message : error);
      // In case of momentary database connection drop, fail soft with in-memory limiter
      return this.localFallback.check(key, config);
    }
  }

  public async reset(key?: string): Promise<void> {
    try {
      if (key) {
        await appPool.query("DELETE FROM rate_limit_entries WHERE key = $1;", [key]);
      } else {
        await appPool.query("DELETE FROM rate_limit_entries;");
      }
    } catch {
      // ignore
    }
    this.localFallback.reset(key);
  }

  public async cleanupExpired(): Promise<number> {
    try {
      const res = await appPool.query("DELETE FROM rate_limit_entries WHERE expires_at < NOW();");
      return res.rowCount || 0;
    } catch {
      return 0;
    }
  }

  public getStats() {
    return {
      backend: "postgresql_atomic",
      activeBuckets: this.localFallback.getStats().activeBuckets,
      totalTrackedIPs: this.localFallback.getStats().totalTrackedIPs,
    };
  }
}

// Global shared atomic rate limiter instance
export const rateLimiter = new PostgresRateLimiter();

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
