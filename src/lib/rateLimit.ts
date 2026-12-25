interface BucketEntry {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private readonly store = new Map<string, BucketEntry>();

  check(key: string, maxRequests: number, windowMs: number, now = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterMs: number;
  } {
    const cutoff = now - windowMs;
    const entry = this.store.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= maxRequests) {
      const oldest = entry.timestamps[0];
      const retryAfterMs = Math.max(0, oldest + windowMs - now);
      this.store.set(key, entry);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    entry.timestamps.push(now);
    this.store.set(key, entry);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - entry.timestamps.length),
      retryAfterMs: 0,
    };
  }

  reset(key: string) {
    this.store.delete(key);
  }
}

export const clientAuthRateLimiter = new SlidingWindowRateLimiter();
