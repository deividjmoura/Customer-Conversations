import { describe, expect, it } from "vitest";
import nextConfig from "./next.config.mjs";

describe("Content Security Policy", () => {
  it("allows the configured Supabase Realtime WebSocket without allowing arbitrary WebSockets", async () => {
    const headerGroups = await nextConfig.headers();
    const csp = headerGroups
      .flatMap((group) => group.headers)
      .find((header) => header.key === "Content-Security-Policy")?.value;

    expect(csp).toContain(
      "connect-src 'self' https: wss://wbgjnkfeiwnwsmrfckpw.supabase.co",
    );
    expect(csp).not.toContain("wss://*");
    expect(csp).not.toContain("wss:;");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
