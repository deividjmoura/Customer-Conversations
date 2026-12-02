import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock, supabaseMock } = vi.hoisted(() => {
  const supabase = {
    auth: { getUser: vi.fn() },
    rpc: vi.fn(),
    from: vi.fn(),
  };
  return { createClientMock: vi.fn(), supabaseMock: supabase };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getSiteUrl: () => "https://customer-conversations.vercel.app" }));

import { NextRequest } from "next/server";
import { POST } from "./route";

describe("POST /api/whatsapp/pairing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = "11111111-1111-1111-1111-111111111111";
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: { id: "admin-1" } } });
    supabaseMock.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { role: "admin", organization_id: "org-1" },
              }),
            }),
          }),
        };
      }
      if (table === "whatsapp_connections") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    });
    supabaseMock.rpc.mockResolvedValue({ error: null });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("bloqueia origem cross-site antes de autenticar ou registrar", async () => {
    const request = new NextRequest("https://customer-conversations.vercel.app/api/whatsapp/pairing", {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({ phone: "4796162721" }),
    });
    const response = await POST(request);
    expect(response.status).toBe(403);
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("preserva conexão e orienta repetir com o mesmo número quando Railway falha", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
    );
    const request = new NextRequest("https://customer-conversations.vercel.app/api/whatsapp/pairing", {
      method: "POST",
      headers: { origin: "https://customer-conversations.vercel.app", "content-type": "application/json" },
      body: JSON.stringify({ phone: "4796162721", accountType: "business" }),
    });
    const response = await POST(request);
    const payload = await response.json();
    expect(response.status).toBe(503);
    expect(payload.error).toContain("mesmo número");
    expect(supabaseMock.rpc).toHaveBeenCalledWith("register_whatsapp_connection", expect.objectContaining({
      p_phone_number: "+554796162721",
    }));
    fetchMock.mockRestore();
  });
});
