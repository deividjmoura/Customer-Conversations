import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "./next.config.mjs";

afterEach(() => vi.unstubAllEnvs());

describe("Content Security Policy", () => {
  it("allows only the configured Supabase Realtime WebSocket origin", async () => {
    const headerGroups = await nextConfig.headers();
    const csp = headerGroups
      .flatMap((group) => group.headers)
      .find((header) => header.key === "Content-Security-Policy")?.value;
    const connectSrc = csp
      ?.split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("connect-src "));

    expect(connectSrc).toBe(
      "connect-src 'self' https: wss://wbgjnkfeiwnwsmrfckpw.supabase.co",
    );
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it("allows signed WhatsApp audio and video URLs in media-src", async () => {
    const headerGroups = await nextConfig.headers();
    const csp = headerGroups
      .flatMap((group) => group.headers)
      .find((header) => header.key === "Content-Security-Policy")?.value;
    const mediaSrc = csp
      ?.split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("media-src "));

    expect(mediaSrc).toBe("media-src 'self' blob: https:");
  });
  it("never weakens clickjacking or script evaluation policy in production, even with preview flag", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("ARENA_PREVIEW", "1");
    const groups = await nextConfig.headers();
    const headers = groups.flatMap((group) => group.headers);
    const csp = headers.find((header) => header.key === "Content-Security-Policy")?.value;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(headers).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
    expect(headers).toContainEqual({ key: "Cross-Origin-Opener-Policy", value: "same-origin" });
    expect(headers).toContainEqual({
      key: "Permissions-Policy",
      value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
    });
  });
  it("allows webpack evaluation only in development and makes Arena embedding opt-in", async () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("ARENA_PREVIEW", "1");
    const headers = (await nextConfig.headers()).flatMap((group) => group.headers);
    expect(headers.find((header) => header.key === "Content-Security-Policy")?.value).toContain("'unsafe-eval'");
    expect(headers.some((header) => header.key === "X-Frame-Options")).toBe(false);
    vi.stubEnv("ARENA_PREVIEW", "0");
    const ordinary = (await nextConfig.headers()).flatMap((group) => group.headers);
    expect(ordinary.find((header) => header.key === "Content-Security-Policy")?.value).toContain("frame-ancestors 'none'");
  });

});
