export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Rate limiter em janela deslizante com limite estrito de chaves em memória (LRU)
 * para proteger endpoints de disparo contra loops acidentais de cliente ou abuso.
 */
export function createSlidingWindowRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
}) {
  const { windowMs, maxRequests, maxKeys = 5_000 } = options;
  const buckets = new Map<string, number[]>();

  return {
    consume(key: string, nowMs = Date.now()): RateLimitResult {
      const cutoff = nowMs - windowMs;
      const existing = buckets.get(key);
      const active = existing ? existing.filter((ts) => ts > cutoff) : [];

      if (active.length >= maxRequests) {
        const oldest = active[0] ?? nowMs;
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
        buckets.delete(key);
        buckets.set(key, active);
        return { allowed: false, remaining: 0, retryAfterSeconds };
      }

      active.push(nowMs);
      buckets.delete(key);
      buckets.set(key, active);

      if (buckets.size > maxKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }

      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - active.length),
        retryAfterSeconds: 0,
      };
    },

    reset() {
      buckets.clear();
    },
  };
}
