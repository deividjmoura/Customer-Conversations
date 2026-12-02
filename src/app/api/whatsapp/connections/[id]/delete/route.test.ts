import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { DELETE } from "./route";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const MAIN_ID = "11111111-1111-4111-8111-111111111111";
const SITE = "https://customer-conversations.example";
const supabase = { from: vi.fn() };

function request(expectedPhone = "+5547992209877") {
  return DELETE(
    new NextRequest(`${SITE}/api/whatsapp/connections/${CONNECTION_ID}/delete`, {
      method: "DELETE",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ expectedPhone }),
    }),
    { params: Promise.resolve({ id: CONNECTION_ID }) },
  );
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("DELETE /api/whatsapp/connections/[id]/delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = MAIN_ID;
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: CONNECTION_ID }, error: null }),
        }),
      }),
    });
  });

  it("bloqueia a exclusão de uma conexão que não pertence ao tenant do admin", async () => {
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await request();

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("não chama o serviço se a verificação de tenant falhar", async () => {
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: { message: "database unavailable" } }),
        }),
      }),
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await request();

    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("só encaminha a exclusão depois de confirmar a conexão sob RLS", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ deleted: true }));
    const response = await request();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(supabase.from).toHaveBeenCalledWith("whatsapp_connections");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://service.example/connections/${CONNECTION_ID}/delete-registration`,
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      method: "DELETE",
      body: JSON.stringify({ expectedPhone: "+5547992209877" }),
    }));
    fetchMock.mockRestore();
  });
});
