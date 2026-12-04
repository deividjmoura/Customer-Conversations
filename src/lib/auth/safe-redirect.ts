/**
 * Accept only same-origin absolute paths for post-authentication redirects.
 * Relative URLs, protocol-relative URLs, control characters, callback loops
 * and backslash-normalized hosts fall back to the dashboard.
 */
export function safeRedirectPath(next: string | null, origin: string): string {
  const fallback = "/dashboard";

  if (
    !next ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    /[\u0000-\u001F\u007F]/.test(next)
  ) {
    return fallback;
  }

  try {
    const base = new URL(origin);
    const target = new URL(next, base);

    if (target.origin !== base.origin) {
      return fallback;
    }

    if (
      !target.pathname.startsWith("/") ||
      target.pathname.startsWith("//") ||
      target.pathname === "/auth/callback" ||
      target.pathname.startsWith("/auth/callback/") ||
      target.pathname === "/api" ||
      target.pathname.startsWith("/api/")
    ) {
      return fallback;
    }

    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Resolve a origem pública confiável da aplicação para links de autenticação e
 * redirecionamentos pós-callback, evitando envenenamento de cabeçalho `Host` /
 * `X-Forwarded-Host`. Em produção exige `NEXT_PUBLIC_SITE_URL` com `https://`.
 */
export function resolveTrustedAuthOrigin(requestUrl: string): string | null {
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const isProduction = process.env.NODE_ENV === "production";

  if (configuredSite) {
    try {
      const parsed = new URL(configuredSite);
      if (isProduction) {
        return parsed.protocol === "https:" ? parsed.origin : null;
      }
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      if (isProduction) return null;
    }
  }

  if (isProduction) {
    return null;
  }

  try {
    const fallback = new URL(requestUrl);
    if (fallback.protocol === "https:" || fallback.protocol === "http:") {
      return fallback.origin;
    }
  } catch {
    // Ignore malformed URL.
  }

  return null;
}
