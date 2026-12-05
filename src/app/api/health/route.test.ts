import { afterEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("retorna liveness mínimo sem vazar estado interno para requisições não autenticadas", async () => {
    vi.stubEnv("HEALTHCHECK_TOKEN", "h".repeat(32));
    const req = new Request("http://localhost/api/health", {
      headers: { "x-request-id": "req-health-001" },
    }) as unknown as NextRequest;

    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-health-001");
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.checks).toBeUndefined();
  });

  it("retorna prontidão real (200 ok vs 503 degraded) para operador autenticado com token constante", async () => {
    const token = "t".repeat(32);
    vi.stubEnv("HEALTHCHECK_TOKEN", token);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("WHATSAPP_SERVICE_URL", "http://whatsapp-internal:8080");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/v1/health")) return new Response("{}", { status: 200 });
      if (url.endsWith("/ready")) return new Response('{"ready":false}', { status: 503 });
      return new Response("{}", { status: 500 });
    });

    const req = new Request("http://localhost/api/health", {
      headers: { authorization: `Bearer ${token}` },
    }) as unknown as NextRequest;

    const res = await GET(req);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.checks).toEqual({
      supabase: "ok",
      whatsappService: "degraded",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
