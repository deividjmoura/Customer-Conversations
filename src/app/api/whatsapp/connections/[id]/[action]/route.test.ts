import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));

vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { POST } from "./route";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const SITE = "https://customer-conversations.example";

// Supabase client mock: `rpc` (disconnect/reconnect) + `from()` (verificação
// de pertencimento RLS-scoped usada pelo reset).
let ownedRow: { id: string; deletion_requested_at?: string | null } | null = { id: CONNECTION_ID };
let ownershipError: { message: string } | null = null;
const supabase = {
  rpc: vi.fn(),
  from: vi.fn(() => ({
    select: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(async () => ({ data: ownedRow, error: ownershipError })),
      })),
    })),
  })),
};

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
    ownedRow = { id: CONNECTION_ID };
    ownershipError = null;
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.rpc.mockResolvedValue({
      data: { connection_id: CONNECTION_ID, connection_status: "disconnected", auto_connect: false },
      error: null,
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
    ownedRow = null;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await call("reset", { confirm: true });
    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("falha fechado se não conseguir verificar a propriedade antes do reset", async () => {
    ownershipError = { message: "database unavailable" };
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

  it("propaga erro HTTP 500 (auth_reset_failed) quando a redefinição falha no serviço", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        { error: "Não foi possível reiniciar o estado de autenticação.", code: "auth_reset_failed" },
        500,
      ),
    );
    const response = await call("reset", { confirm: true });
    const payload = await response.json();

    expect(response.status).toBe(500);
    expect(payload.code).toBe("auth_reset_failed");
    expect(payload.error).toContain("reiniciar o estado de autenticação");
    fetchMock.mockRestore();
  });

  it("retorna 502 com código específico quando o serviço está inacessível na redefinição", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      }),
    );
    const response = await call("reset", { confirm: true });
    const payload = await response.json();

    expect(response.status).toBe(502);
    expect(payload.code).toBe("connection_refused");
    expect(payload.error).toContain("indisponível");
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

  it("bloqueia ação em conexão de outra organização (connection_not_found)", async () => {
    // A RPC administrativa filtra por organização do usuário autenticado:
    // uma conexão de outra org retorna connection_not_found, nunca 404 vazio.
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "connection_not_found" } });
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const response = await call("disconnect");
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain("não encontrada nesta organização");
    // O serviço não é contatado para uma conexão fora da organização.
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });

  it("bloqueia reset de conexão de outra organização (RLS retorna vazio)", async () => {
    // O reset não usa RPC administrativa; a verificação RLS-scoped impede
    // que um admin resete a sessão de uma conexão de outra org.
    ownedRow = null;
    const fetchMock = vi.spyOn(globalThis, "fetch");

    const response = await call("reset", { confirm: true });
    const payload = await response.json();

    expect(response.status).toBe(404);
    expect(payload.error).toContain("não encontrada nesta organização");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
  });
  it("reconexão de conexão em exclusão definitiva é recusada pelo banco e não chega ao serviço", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "connection_deleting" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({}));
    const response = await call("reconnect");
    const payload = await response.json();
    expect(response.status).toBe(409);
    expect(payload.code).toBe("connection_deleting");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redefinição de sessão de conexão em exclusão definitiva é bloqueada antes do serviço", async () => {
    ownedRow = { id: CONNECTION_ID, deletion_requested_at: "2026-12-03T10:00:00Z" };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({}));
    const response = await call("reset", { confirm: true });
    const payload = await response.json();
    expect(response.status).toBe(409);
    expect(payload.code).toBe("connection_deleting");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
