import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildProtectedRateLimitKeys,
  canonicalizeIpAddress,
  consumeMagicLinkRateLimit,
  extractTrustedClientIp,
  type AuthRateLimitRpcClient,
} from "./rate-limit";

/**
 * Simulador transacional fiel à RPC PostgreSQL `public.consume_auth_rate_limit`
 * (mesmas constantes, janelas, suporte a `p_ip_key = null` e serialização atômica).
 */
function createSharedAtomicPgRateLimitStore(nowRef: { nowMs: number }) {
  const buckets = new Map<
    string,
    { windowStartedMs: number; count: number; lastRequestMs: number; expiresMs: number }
  >();
  let queue = Promise.resolve();

  const client: AuthRateLimitRpcClient = {
    rpc(_fn, { p_email_key, p_ip_key }) {
      const op = queue.then(() => {
        if (
          !/^email:[0-9a-f]{64}$/.test(p_email_key) ||
          (p_ip_key !== null && !/^ip:[0-9a-f]{64}$/.test(p_ip_key))
        ) {
          return { data: null, error: { message: "invalid_rate_limit_key", code: "22023" } };
        }

        const now = nowRef.nowMs;
        for (const [k, v] of buckets) {
          if (v.expiresMs <= now) buckets.delete(k);
        }

        const emailCooldownMs = 20_000;
        const windowMs = 15 * 60_000;
        const emailMax = 5;
        const ipMax = 12;

        const emailRow = buckets.get(p_email_key);
        if (emailRow && emailRow.expiresMs > now) {
          const elapsed = now - emailRow.lastRequestMs;
          if (elapsed < emailCooldownMs) {
            return {
              data: {
                allowed: false,
                reason: "email_cooldown",
                retry_after_seconds: Math.max(1, Math.ceil((emailCooldownMs - elapsed) / 1000)),
              },
              error: null,
            };
          }
          if (emailRow.count >= emailMax) {
            return {
              data: {
                allowed: false,
                reason: "email_window",
                retry_after_seconds: Math.max(1, Math.ceil((emailRow.expiresMs - now) / 1000)),
              },
              error: null,
            };
          }
        }

        if (p_ip_key !== null) {
          const ipRow = buckets.get(p_ip_key);
          if (ipRow && ipRow.expiresMs > now && ipRow.count >= ipMax) {
            return {
              data: {
                allowed: false,
                reason: "ip_window",
                retry_after_seconds: Math.max(1, Math.ceil((ipRow.expiresMs - now) / 1000)),
              },
              error: null,
            };
          }
        }

        if (emailRow && emailRow.expiresMs > now) {
          emailRow.count += 1;
          emailRow.lastRequestMs = now;
        } else {
          buckets.set(p_email_key, {
            windowStartedMs: now,
            count: 1,
            lastRequestMs: now,
            expiresMs: now + windowMs,
          });
        }

        if (p_ip_key !== null) {
          const ipRow = buckets.get(p_ip_key);
          if (ipRow && ipRow.expiresMs > now) {
            ipRow.count += 1;
            ipRow.lastRequestMs = now;
          } else {
            buckets.set(p_ip_key, {
              windowStartedMs: now,
              count: 1,
              lastRequestMs: now,
              expiresMs: now + windowMs,
            });
          }
        }

        return {
          data: { allowed: true, reason: null, retry_after_seconds: 20 },
          error: null,
        };
      });
      queue = op.then(
        () => undefined,
        () => undefined,
      );
      return op;
    },
  };

  return { client, buckets };
}

describe("rate-limit compartilhado e extração segura de IP", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("AUTH_RATE_LIMIT_SECRET", "segredo-exclusivo-do-servidor-para-hmac-256");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gera identificadores HMAC-SHA256 protegidos para IP válido e nunca expõe e-mail ou IP em texto aberto", () => {
    vi.stubEnv("TRUSTED_PROXY_DEPTH", "1");
    const headers = new Headers({ "x-forwarded-for": "203.0.113.42" });
    const { emailKey, ipKey, trustedIpResolved } = buildProtectedRateLimitKeys(
      "Maria@Empresa.com.br",
      headers,
    );

    expect(trustedIpResolved).toBe(true);
    expect(emailKey).toMatch(/^email:[0-9a-f]{64}$/);
    expect(ipKey).toMatch(/^ip:[0-9a-f]{64}$/);
    expect(emailKey).not.toContain("maria");
    expect(ipKey).not.toContain("203.0.113.42");
  });

  it("ignora cabeçalhos falsificados pelo navegador (X-Forwarded-For, X-Real-IP, CF-Connecting-IP) e NÃO presume detecção automática por RAILWAY_ENVIRONMENT", () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT", "production");
    vi.stubEnv("RAILWAY_SERVICE_ID", "svc-123");

    const spoofedHeaders = new Headers({
      "x-forwarded-for": "198.51.100.1, 198.51.100.99",
      "x-real-ip": "198.51.100.2",
      "cf-connecting-ip": "198.51.100.3",
      "x-vercel-forwarded-for": "198.51.100.4",
    });

    expect(extractTrustedClientIp(spoofedHeaders)).toBeNull();

    const keys = buildProtectedRateLimitKeys("ana@empresa.com.br", spoofedHeaders);
    expect(keys.trustedIpResolved).toBe(false);
    expect(keys.ipKey).toBeNull();
  });

  it("usa X-Real-IP sanitizado pela borda pública Railway somente com opt-in explícito", () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT", "production");
    vi.stubEnv("TRUST_RAILWAY_EDGE_HEADERS", "1");
    const headers = new Headers({
      "x-real-ip": "::ffff:203.0.113.77",
      "x-forwarded-for": "198.51.100.1, 198.51.100.2",
    });
    expect(extractTrustedClientIp(headers)).toBe("203.0.113.77");

    // Sem o opt-in, cabeçalhos Railway não são presumidos confiáveis.
    vi.stubEnv("TRUST_RAILWAY_EDGE_HEADERS", "0");
    expect(extractTrustedClientIp(headers)).toBeNull();

    // Um X-Real-IP inválido nunca vira chave de rate limit.
    vi.stubEnv("TRUST_RAILWAY_EDGE_HEADERS", "1");
    expect(extractTrustedClientIp(new Headers({ "x-real-ip": "not-an-ip" }))).toBeNull();
  });

  it("lê o salto confiável da direita para a esquerda em TRUSTED_PROXY_DEPTH=1 e =2, ignorando prefixos falsos ou cadeias curtas", () => {
    vi.stubEnv("TRUSTED_PROXY_DEPTH", "1");
    const directEdgeHeaders = new Headers({
      "x-forwarded-for": "1.1.1.1, 8.8.8.8, ::ffff:203.0.113.77",
      "x-real-ip": "9.9.9.9",
    });
    expect(extractTrustedClientIp(directEdgeHeaders)).toBe("203.0.113.77");
    expect(canonicalizeIpAddress("::ffff:203.0.113.77")).toBe("203.0.113.77");

    vi.stubEnv("TRUSTED_PROXY_DEPTH", "2");
    const cdnPlusEdgeHeaders = new Headers({
      "x-forwarded-for": "1.1.1.1, 198.51.100.55, 172.64.0.10",
    });
    expect(extractTrustedClientIp(cdnPlusEdgeHeaders)).toBe("198.51.100.55");

    // Cadeia com menos saltos que TRUSTED_PROXY_DEPTH não cai para salto falsificável.
    const tooShortChain = new Headers({ "x-forwarded-for": "198.51.100.55" });
    expect(extractTrustedClientIp(tooShortChain)).toBeNull();
  });

  it("na ausência de IP confiável, NÃO usa bucket global compartilhado: múltiplos usuários distintos não bloqueiam uns aos outros, mantendo o limite individual por e-mail", async () => {
    const clock = { nowMs: 1_700_000_000_000 };
    const sharedStore = createSharedAtomicPgRateLimitStore(clock);
    const noIpHeaders = new Headers();

    // 30 usuários legítimos diferentes solicitam acesso simultaneamente sem IP confiável:
    // nenhum bloqueia o outro (não existe bucket global compartilhado).
    const distinctUsers = await Promise.all(
      Array.from({ length: 30 }, (_, idx) =>
        consumeMagicLinkRateLimit(
          sharedStore.client,
          `usuario-${idx + 1}@empresa.com.br`,
          noIpHeaders,
        ),
      ),
    );
    expect(distinctUsers.every((r) => r.status === "allowed")).toBe(true);

    // O mesmo usuário tentando reenviar imediatamente continua bloqueado por email_cooldown.
    const immediateRepeat = await consumeMagicLinkRateLimit(
      sharedStore.client,
      "usuario-1@empresa.com.br",
      noIpHeaders,
    );
    expect(immediateRepeat).toMatchObject({
      status: "limited",
      reason: "email_cooldown",
    });
  });

  it("serializa solicitações concorrentes entre múltiplas instâncias, aplica limites por e-mail/IP confiável e reseta após expiração", async () => {
    vi.stubEnv("TRUSTED_PROXY_DEPTH", "1");
    const clock = { nowMs: 1_700_000_000_000 };
    const sharedStore = createSharedAtomicPgRateLimitStore(clock);
    const headers = new Headers({ "x-forwarded-for": "203.0.113.10" });

    // Rajada concorrente de 8 chamadas simultâneas para o mesmo e-mail: apenas 1 passa.
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        consumeMagicLinkRateLimit(sharedStore.client, "ana@empresa.com.br", headers),
      ),
    );
    const allowedInBurst = burst.filter((r) => r.status === "allowed");
    const limitedInBurst = burst.filter((r) => r.status === "limited");
    expect(allowedInBurst).toHaveLength(1);
    expect(limitedInBurst).toHaveLength(7);
    if (limitedInBurst[0]?.status === "limited") {
      expect(limitedInBurst[0].reason).toBe("email_cooldown");
      expect(limitedInBurst[0].retryAfterSeconds).toBe(20);
    }

    // Mais 4 envios espaçados em 61s completam o teto de 5 envios por 15 minutos do e-mail.
    for (let i = 2; i <= 5; i++) {
      clock.nowMs += 21_000;
      const res = await consumeMagicLinkRateLimit(sharedStore.client, "ana@empresa.com.br", headers);
      expect(res.status).toBe("allowed");
    }

    // 6ª tentativa dentro dos 15 minutos é bloqueada por email_window.
    clock.nowMs += 61_000;
    const sixth = await consumeMagicLinkRateLimit(sharedStore.client, "ana@empresa.com.br", headers);
    expect(sixth.status).toBe("limited");
    if (sixth.status === "limited") {
      expect(sixth.reason).toBe("email_window");
      expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Outros e-mails a partir do MESMO IP confiável consomem até completar 12 solicitações no IP.
    for (let idx = 6; idx <= 12; idx++) {
      const res = await consumeMagicLinkRateLimit(
        sharedStore.client,
        `usuario${idx}@empresa.com.br`,
        headers,
      );
      expect(res.status).toBe("allowed");
    }
    const thirteenthIp = await consumeMagicLinkRateLimit(
      sharedStore.client,
      "usuario13@empresa.com.br",
      headers,
    );
    expect(thirteenthIp).toMatchObject({ status: "limited", reason: "ip_window" });

    // Após expirar a janela de 15 minutos, tanto o e-mail quanto o IP voltam a permitir envio.
    clock.nowMs += 16 * 60_000;
    const afterExpiry = await consumeMagicLinkRateLimit(
      sharedStore.client,
      "ana@empresa.com.br",
      headers,
    );
    expect(afterExpiry.status).toBe("allowed");
  });

  it("falha fechado (unavailable) quando a RPC de rate limit retorna erro, payload inválido ou exceção", async () => {
    const headers = new Headers();

    const errorClient: AuthRateLimitRpcClient = {
      rpc: () => Promise.resolve({ data: null, error: { message: "db_down" } }),
    };
    expect(await consumeMagicLinkRateLimit(errorClient, "a@b.com", headers)).toEqual({
      status: "unavailable",
      retryAfterSeconds: 30,
    });

    const throwingClient: AuthRateLimitRpcClient = {
      rpc: () => Promise.reject(new Error("network timeout")),
    };
    expect(await consumeMagicLinkRateLimit(throwingClient, "a@b.com", headers)).toEqual({
      status: "unavailable",
      retryAfterSeconds: 30,
    });

    const malformedClient: AuthRateLimitRpcClient = {
      rpc: () => Promise.resolve({ data: "unexpected", error: null }),
    };
    expect(await consumeMagicLinkRateLimit(malformedClient, "a@b.com", headers)).toEqual({
      status: "unavailable",
      retryAfterSeconds: 30,
    });
  });
});
