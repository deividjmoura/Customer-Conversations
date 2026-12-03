import { describe, expect, it } from "vitest";
import nextConfig from "./next.config.mjs";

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
});
