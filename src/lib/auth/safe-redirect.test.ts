import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveTrustedAuthOrigin, safeRedirectPath } from "./safe-redirect";

describe("safeRedirectPath", () => {
  const origin = "https://app.example.com";

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("preserves a same-origin path, query and fragment", () => {
    expect(safeRedirectPath("/dashboard?tab=open#latest", origin)).toBe(
      "/dashboard?tab=open#latest",
    );
  });

  it.each([
    null,
    "",
    "dashboard",
    "https://evil.example",
    "//evil.example",
    "@evil.example",
    "/\\\\evil.example",
    "/\\\\@evil.example",
    "/dashboard\r\nSet-Cookie: hacked=1",
    "/dashboard\u0000evil",
    "/auth/callback?code=loop",
    "/api/auth/logout",
  ])("falls back for an unsafe destination: %s", (next) => {
    expect(safeRedirectPath(next, origin)).toBe("/dashboard");
  });

  it("rejects a URL that normalizes to another origin", () => {
    expect(safeRedirectPath("/\\\\evil.example/path", origin)).toBe(
      "/dashboard",
    );
  });

  it("allows an encoded slash as an ordinary same-origin path", () => {
    expect(safeRedirectPath("/%2F%2Fevil.example", origin)).toBe(
      "/%2F%2Fevil.example",
    );
  });

  it("exige NEXT_PUBLIC_SITE_URL com HTTPS em produção e ignora Host envenenado", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(resolveTrustedAuthOrigin("https://evil-host.example/api/auth/magic-link")).toBeNull();

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://inseguro.example");
    expect(resolveTrustedAuthOrigin("https://evil-host.example/api/auth/magic-link")).toBeNull();

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://app.oficial.com.br/caminho");
    expect(resolveTrustedAuthOrigin("https://evil-host.example/api/auth/magic-link")).toBe(
      "https://app.oficial.com.br",
    );
  });
});
