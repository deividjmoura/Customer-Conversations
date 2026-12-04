import { createHmac } from "node:crypto";
import { isIP } from "node:net";

export type RateLimitBlockReason = "email_cooldown" | "email_window" | "ip_window";

export type MagicLinkRateLimitOutcome =
  | {
      status: "allowed";
      cooldownSeconds: number;
    }
  | {
      status: "limited";
      retryAfterSeconds: number;
      reason: RateLimitBlockReason;
    }
  | {
      status: "unavailable";
      retryAfterSeconds: number;
    };

export interface AuthRateLimitRpcClient {
  rpc(
    fn: "consume_auth_rate_limit",
    args: { p_email_key: string; p_ip_key: string | null },
  ): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
}

const DEFAULT_COOLDOWN_SECONDS = 20;
const UNAVAILABLE_RETRY_SECONDS = 30;
const MAX_TRUSTED_PROXY_DEPTH = 16;

function resolveRateLimitSecret(): string {
  const candidates = [
    process.env.AUTH_RATE_LIMIT_SECRET,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.WHATSAPP_SERVICE_TOKEN,
    process.env.WHATSAPP_WEBHOOK_SECRET,
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed && trimmed.length >= 16) {
      return `cc-auth-rate-limit-v1:${trimmed}`;
    }
  }
  return `cc-auth-rate-limit-v1-fallback:${(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "local").trim()}`;
}

function hmacHex(domain: "email" | "ip", value: string): string {
  return createHmac("sha256", resolveRateLimitSecret())
    .update(`${domain}:${value}`, "utf8")
    .digest("hex");
}

/**
 * Canonicaliza endereços IPv4/IPv6 válidos (incluindo IPv4 mapeado em IPv6
 * como `::ffff:203.0.113.10`) e rejeita entradas arbitrárias.
 */
export function canonicalizeIpAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let candidate = raw.trim();
  if (!candidate || candidate.length > 64) return null;

  if (candidate.startsWith("[") && candidate.endsWith("]")) {
    candidate = candidate.slice(1, -1);
  }

  const lower = candidate.toLowerCase();
  if (lower.startsWith("::ffff:")) {
    const mappedV4 = lower.slice("::ffff:".length);
    if (isIP(mappedV4) === 4) {
      return mappedV4;
    }
  }

  const version = isIP(lower);
  if (version === 4 || version === 6) {
    return lower;
  }
  return null;
}

/**
 * Extrai o IP do cliente somente de fontes verificadas pela infraestrutura,
 * nunca confiando cegamente em `X-Forwarded-For` ou `X-Real-IP` controláveis
 * pelo cliente quando não há proxy reverso confiável explicitamente configurado.
 *
 * Sobre o Railway:
 * - A documentação pública da plataforma recomenda `X-Real-IP` para identificar
 *   o IP remoto do cliente. A borda HTTP pública sobrescreve esse cabeçalho; não
 *   dependa de uma quantidade fixa de saltos em `X-Forwarded-For`.
 * - A leitura é opt-in por `TRUST_RAILWAY_EDGE_HEADERS=1`: só habilite quando
 *   todas as requisições relevantes chegam pela borda HTTP pública do Railway e
 *   os serviços no mesmo ambiente são confiáveis. Chamadas via `*.railway.internal`
 *   não passam pela sanitização da borda e podem enviar cabeçalhos próprios.
 * - Se houver CDN externo, verifique a cadeia e a origem antes de habilitar.
 *   Sem confirmação, mantenha apenas o limite por e-mail; nunca use um bucket
 *   global nem presuma que `TRUSTED_PROXY_DEPTH=1/2` representa a topologia Railway.
 */
export function extractTrustedClientIp(headers: Headers): string | null {
  // 1. Plataforma Vercel: cabeçalho sobrescrito na borda da própria plataforma.
  if (process.env.VERCEL === "1") {
    const vercelForwarded = headers.get("x-vercel-forwarded-for");
    if (vercelForwarded) {
      const hops = vercelForwarded
        .split(",")
        .map((part) => canonicalizeIpAddress(part))
        .filter((ip): ip is string => ip !== null);
      if (hops.length > 0) {
        return hops[hops.length - 1];
      }
    }
  }

  // 2. Railway: usa X-Real-IP (não X-Forwarded-For), somente com opt-in
  //    explícito após confirmar que a borda HTTP pública é o caminho confiável.
  if (process.env.TRUST_RAILWAY_EDGE_HEADERS === "1") {
    const railwayIp = canonicalizeIpAddress(headers.get("x-real-ip"));
    if (railwayIp) return railwayIp;
  }

  // 3. Cloudflare explícito: somente quando o operador confirma que a origem
  //    aceita tráfego exclusivamente pela borda autenticada da Cloudflare.
  if (process.env.TRUST_CLOUDFLARE_HEADERS === "1") {
    const cfIp = canonicalizeIpAddress(headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  // 4. Proxy reverso genérico com profundidade explícita (`TRUSTED_PROXY_DEPTH >= 1`,
  //    ex.: `1` na borda direta do Railway): lê o salto da DIREITA para a
  //    ESQUERDA (`hops.length - depth`), ignorando quaisquer IPs falsos
  //    injetados à esquerda pelo navegador.
  const rawDepth = process.env.TRUSTED_PROXY_DEPTH?.trim();
  if (rawDepth && /^[1-9][0-9]*$/.test(rawDepth)) {
    const depth = Math.min(Number(rawDepth), MAX_TRUSTED_PROXY_DEPTH);
    const xff = headers.get("x-forwarded-for");
    if (xff) {
      const hops = xff.split(",").map((part) => part.trim());
      if (hops.length >= depth) {
        const targetHop = hops[hops.length - depth];
        const validated = canonicalizeIpAddress(targetHop);
        if (validated) return validated;
      }
    }
  }

  return null;
}

/**
 * Gera chaves protegidas por HMAC-SHA256 (sem e-mail ou IP em texto aberto)
 * para armazenamento atômico em `private.auth_rate_limits`.
 *
 * Quando nenhum IP confiável pode ser verificado (`ipKey: null`), NUNCA usa um
 * bucket global compartilhado entre usuários distintos: o limite atômico por
 * e-mail (`60s` de cooldown + `5 / 15 min`) permanece ativo sem permitir que
 * solicitações de terceiros bloqueiem globalmente outros cadastros e logins.
 */
export function buildProtectedRateLimitKeys(
  normalizedEmail: string,
  headers: Headers,
): { emailKey: string; ipKey: string | null; trustedIpResolved: boolean } {
  const emailDigest = hmacHex("email", normalizedEmail.trim().toLowerCase());
  const trustedIp = extractTrustedClientIp(headers);

  if (trustedIp) {
    return {
      emailKey: `email:${emailDigest}`,
      ipKey: `ip:${hmacHex("ip", trustedIp)}`,
      trustedIpResolved: true,
    };
  }

  return {
    emailKey: `email:${emailDigest}`,
    ipKey: null,
    trustedIpResolved: false,
  };
}

function isRateLimitBlockReason(value: unknown): value is RateLimitBlockReason {
  return (
    value === "email_cooldown" ||
    value === "email_window" ||
    value === "ip_window"
  );
}

/**
 * Consome de forma atômica e compartilhada (PostgreSQL via cliente administrativo
 * `service_role` exclusivamente no backend) a cota de envio de e-mail de
 * autenticação. Falha fechado (`status: "unavailable"`) caso o mecanismo
 * compartilhado retorne erro ou fique indisponível.
 */
export async function consumeMagicLinkRateLimit(
  adminClient: AuthRateLimitRpcClient,
  normalizedEmail: string,
  headers: Headers,
): Promise<MagicLinkRateLimitOutcome> {
  const { emailKey, ipKey } = buildProtectedRateLimitKeys(normalizedEmail, headers);

  try {
    const { data, error } = await adminClient.rpc("consume_auth_rate_limit", {
      p_email_key: emailKey,
      p_ip_key: ipKey,
    });

    if (error || !data || typeof data !== "object") {
      return {
        status: "unavailable",
        retryAfterSeconds: UNAVAILABLE_RETRY_SECONDS,
      };
    }

    const payload = data as Record<string, unknown>;
    const rawRetry = Number(payload.retry_after_seconds);
    const safeSeconds =
      Number.isFinite(rawRetry) && rawRetry >= 1
        ? Math.ceil(rawRetry)
        : DEFAULT_COOLDOWN_SECONDS;

    if (payload.allowed === true) {
      return {
        status: "allowed",
        cooldownSeconds: safeSeconds,
      };
    }

    if (payload.allowed === false) {
      return {
        status: "limited",
        retryAfterSeconds: safeSeconds,
        reason: isRateLimitBlockReason(payload.reason)
          ? payload.reason
          : "email_cooldown",
      };
    }

    return {
      status: "unavailable",
      retryAfterSeconds: UNAVAILABLE_RETRY_SECONDS,
    };
  } catch {
    return {
      status: "unavailable",
      retryAfterSeconds: UNAVAILABLE_RETRY_SECONDS,
    };
  }
}
