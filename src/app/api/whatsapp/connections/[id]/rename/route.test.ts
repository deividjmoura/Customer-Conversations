import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { guardMock } = vi.hoisted(() => ({ guardMock: vi.fn() }));
vi.mock("@/lib/whatsapp/admin-guard", () => ({ requireAdminRequest: guardMock }));

import { PATCH } from "./route";

const CONNECTION_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const SITE = "https://customer-conversations.example";
const supabase = { rpc: vi.fn() };

function call(displayName: unknown, id = CONNECTION_ID) {
  return PATCH(
    new NextRequest(`${SITE}/api/whatsapp/connections/${id}/rename`, {
      method: "PATCH",
      headers: { origin: SITE, "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("PATCH /api/whatsapp/connections/[id]/rename", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    guardMock.mockResolvedValue({ ok: true, supabase, userId: "admin-1" });
    supabase.rpc.mockResolvedValue({ data: "Atendimento principal", error: null });
  });

  it("persiste o nome pela RPC vinculada ao UUID real", async () => {
    const response = await call("  Atendimento principal  ");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, displayName: "Atendimento principal" });
    expect(supabase.rpc).toHaveBeenCalledWith("rename_whatsapp_connection", {
      p_connection_id: CONNECTION_ID,
      p_display_name: "Atendimento principal",
    });
  });

  it("permite remover o rótulo e voltar a identificar pelo telefone", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: null });
    const response = await call("   ");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, displayName: null });
    expect(supabase.rpc).toHaveBeenCalledWith("rename_whatsapp_connection", {
      p_connection_id: CONNECTION_ID,
      p_display_name: null,
    });
  });

  it("rejeita nomes acima de 80 caracteres antes de chamar o banco", async () => {
    const response = await call("x".repeat(81));
    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("rejeita UUID inválido", async () => {
    const response = await call("Nome", "not-a-uuid");
    expect(response.status).toBe(400);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("não revela nem permite renomear conexão de outra organização", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "connection_not_found" } });
    const response = await call("Vendas");
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe("connection_not_found");
  });

  it("recusa conexão já marcada para exclusão", async () => {
    supabase.rpc.mockResolvedValue({ data: null, error: { message: "connection_deleting" } });
    const response = await call("Vendas");
    expect(response.status).toBe(409);
  });

  it("exige sessão administrativa", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: "Somente administradores" }), { status: 403 }),
    });
    const response = await call("Vendas");
    expect(response.status).toBe(403);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});
