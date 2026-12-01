/**
 * Accept only same-origin absolute paths for post-authentication redirects.
 * Relative URLs, protocol-relative URLs and backslash-normalized hosts fall
 * back to the dashboard.
 */
export function safeRedirectPath(next: string | null, origin: string): string {
  const fallback = "/dashboard";

  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return fallback;
  }

  try {
    const base = new URL(origin);
    const target = new URL(next, base);

    if (target.origin !== base.origin) {
      return fallback;
    }

    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return fallback;
  }
}
