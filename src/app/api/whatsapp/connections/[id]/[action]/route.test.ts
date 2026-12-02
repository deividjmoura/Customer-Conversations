import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { POST } from "./route";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const SITE = "https://customer-conversations.example";
const supabase = { rpc: vi.fn(), from: vi.fn() };

function call(action: string, body: unknown = {}, id = CONNECTION_ID) {
  return POST(
    new NextRequest(`${SITE}/api/whatsapp/connections/${id}/${action}`, {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id, action }) },
  );
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/whatsapp/connections/[id]/[action]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WHATSAPP_SERVICE_URL = "https://service.example";
    process.env.WHATSAPP_SERVICE_TOKEN = "test-token";
    process.env.WHATSAPP_CONNECTION_ID = "11111111-1111-4111-8111-111111111111";
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.rpc.mockResolvedValue({
      data: { connection_id: CONNECTION_ID, connection_status: "disconnected", auto_connect: false },
      error: null,
    });
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: CONNECTION_ID }, error: null }),
        }),
      }),
    });
  });

  it("desconecta: registra intenção no banco e confirma no serviço", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ connectionId: CONNECTION_ID, status: "disconnected" }));

    const response = await call("disconnect");
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.ok).toBe(true);
    expect(payload.serviceConfirmed).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith("disconnect_whatsapp_connection", {
      p_connection_id: CONNECTION_ID,
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `https://service.example/connections/${CONNECTION_ID}/disconnect`,
    );
    fetchMock.mockRestore();
  });

  it("desconexão registrada mesmo com serviço fora, sem apagar credenciais", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));

    const response = await call("disconnect");
    const payload = await response.json();

    expect(response.status).toBe(502);
    expect(payload.ok).toBe(false);
    expect(payload.serviceConfirmed).toBe(false);
    expect(payload.database.auto_connect).toBe(false);
    expect(payload.warning).toContain("nenhuma credencial foi apagada");
    fetchMock.mockRestore();
  });

  it("reconecta reabilitando auto_connect antes de acionar o serviço", async () => {
    supabase.rpc.mockResolvedValue({ data: { connection_id: CONNECTION_ID, auto_connect: true }, error: null });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ connectionId: CONNECTION_ID, accepted: true }));

    const response = await call("reconnect");
    expect(response.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith("enable_whatsapp_connection", {
      p_connection_id: CONNECTION_ID,
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(`/connections/${CONNECTION_ID}/reconnect`);
    fetchMock.mockRestore();
  });

  it("não permite resetar conexão que não pertence à organização do admin", async () => {
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call("reset", { confirm: true });
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("falha fechado se não conseguir verificar a propriedade antes do reset", async () => {
    supabase.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: { message: "database unavailable" } }),
        }),
      }),
    });
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call("reset", { confirm: true });
    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("exige confirmação do serviço para redefinir sessão", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "Envie confirm:true", code: "reset_confirmation_required" }, 409),
    );
    const response = await call("reset", {});
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("reset_confirmation_required");
    fetchMock.mockRestore();
  });

  it("rejeita ação desconhecida e identificador inválido", async () => {
    expect((await call("delete")).status).toBe(404);
    expect((await call("disconnect", {}, "not-a-uuid")).status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("retorna 403 quando o usuário não é administrador", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "Somente administradores" }), { status: 403 }),
    });
    expect((await call("disconnect")).status).toBe(403);
  });
});
