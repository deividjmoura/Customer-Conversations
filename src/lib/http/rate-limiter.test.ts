import { describe, expect, it } from "vitest";
import { createSlidingWindowRateLimiter } from "./rate-limiter";

describe("createSlidingWindowRateLimiter", () => {
  it("permite até maxRequests dentro da janela e retorna Retry-After preciso ao exceder", () => {
    const limiter = createSlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 3, maxKeys: 2 });

    expect(limiter.consume("user-1", 1_000)).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 0 });
    expect(limiter.consume("user-1", 2_000)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(limiter.consume("user-1", 3_000)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });

    const blocked = limiter.consume("user-1", 10_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(51);

    // Após expirar a janela da primeira requisição: volta a permitir
    expect(limiter.consume("user-1", 61_500).allowed).toBe(true);
  });
});
