export interface AuthRateLimitCheck {
  allowed: boolean;
  retryAfterSeconds: number;
  reason?: "cooldown" | "email_window" | "ip_window";
}

interface BucketEntry {
  timestamps: number[];
  lastSentAt: number;
}

const DEFAULT_COOLDOWN_MS = 60_000;
const DEFAULT_WINDOW_MS = 15 * 60_000;
const MAX_PER_EMAIL_PER_WINDOW = 5;
const MAX_PER_IP_PER_WINDOW = 12;
const MAX_BUCKETS = 5_000;

export class AuthRateLimiter {
  private readonly emailBuckets = new Map<string, BucketEntry>();
  private readonly ipBuckets = new Map<string, BucketEntry>();

  constructor(
    private readonly options: {
      cooldownMs?: number;
      windowMs?: number;
      maxPerEmail?: number;
      maxPerIp?: number;
    } = {},
  ) {}

  consume(emailKey: string, ipKey: string | null, now = Date.now()): AuthRateLimitCheck {
    const cooldownMs = this.options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    const windowMs = this.options.windowMs ?? DEFAULT_WINDOW_MS;
    const maxPerEmail = this.options.maxPerEmail ?? MAX_PER_EMAIL_PER_WINDOW;
    const maxPerIp = this.options.maxPerIp ?? MAX_PER_IP_PER_WINDOW;

    this.pruneIfNeeded(now, windowMs);

    const emailEntry = this.readPruned(this.emailBuckets, emailKey, now, windowMs);

    // 1. Cooldown mínimo entre reenvios para o mesmo endereço de e-mail.
    if (emailEntry.lastSentAt > 0 && now - emailEntry.lastSentAt < cooldownMs) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((cooldownMs - (now - emailEntry.lastSentAt)) / 1000),
      );
      return { allowed: false, retryAfterSeconds, reason: "cooldown" };
    }

    // 2. Limite acumulado por e-mail na janela móvel.
    if (emailEntry.timestamps.length >= maxPerEmail) {
      const oldest = emailEntry.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      return { allowed: false, retryAfterSeconds, reason: "email_window" };
    }

    // 3. Limite acumulado por origem/IP na janela móvel.
    const normalizedIp = ipKey?.trim() || null;
    const ipEntry = normalizedIp
      ? this.readPruned(this.ipBuckets, normalizedIp, now, windowMs)
      : null;

    if (ipEntry && ipEntry.timestamps.length >= maxPerIp) {
      const oldest = ipEntry.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      return { allowed: false, retryAfterSeconds, reason: "ip_window" };
    }

    emailEntry.timestamps.push(now);
    emailEntry.lastSentAt = now;
    this.emailBuckets.set(emailKey, emailEntry);

    if (normalizedIp && ipEntry) {
      ipEntry.timestamps.push(now);
      ipEntry.lastSentAt = now;
      this.ipBuckets.set(normalizedIp, ipEntry);
    }

    return {
      allowed: true,
      retryAfterSeconds: Math.ceil(cooldownMs / 1000),
    };
  }

  reset(): void {
    this.emailBuckets.clear();
    this.ipBuckets.clear();
  }

  private readPruned(
    store: Map<string, BucketEntry>,
    key: string,
    now: number,
    windowMs: number,
  ): BucketEntry {
    const existing = store.get(key);
    if (!existing) {
      return { timestamps: [], lastSentAt: 0 };
    }
    const timestamps = existing.timestamps.filter((ts) => now - ts < windowMs);
    if (timestamps.length === 0 && now - existing.lastSentAt >= windowMs) {
      store.delete(key);
      return { timestamps: [], lastSentAt: 0 };
    }
    return { timestamps, lastSentAt: existing.lastSentAt };
  }

  private pruneIfNeeded(now: number, windowMs: number): void {
    if (this.emailBuckets.size <= MAX_BUCKETS && this.ipBuckets.size <= MAX_BUCKETS) {
      return;
    }
    for (const [key, entry] of this.emailBuckets) {
      if (now - entry.lastSentAt >= windowMs) this.emailBuckets.delete(key);
    }
    for (const [key, entry] of this.ipBuckets) {
      if (now - entry.lastSentAt >= windowMs) this.ipBuckets.delete(key);
    }
  }
}

export const magicLinkRateLimiter = new AuthRateLimiter();

export function extractClientRateLimitKey(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 128);
  }
  const realIp = headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 128) : null;
}
