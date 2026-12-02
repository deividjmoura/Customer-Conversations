import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseIngestConnector } from "./connector";
import type { NormalizedInboundEvent } from "./types";

const CONNECTION_ID = "11111111-1111-1111-1111-111111111111";

function makeEvent(overrides: Partial<NormalizedInboundEvent> = {}): NormalizedInboundEvent {
  return {
    provider: "baileys",
    external_message_id: "msg-1",
    customer_phone: "+5511999999999",
    connection_phone: "+5511999999000",
    message_type: "text",
    content: "Olá",
    sender_name: "Cliente",
    timestamp: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

/**
 * Simula o cliente Supabase, cujo `rpc` retorna `{ data, error }`.
 */
function makeSupabase(rpcImpl: (name: string, payload: unknown) => Promise<unknown>) {
  return {
    rpc: vi.fn((name: string, payload: unknown) => rpcImpl(name, payload)),
  } as unknown as SupabaseClient;
}

describe("SupabaseIngestConnector", () => {
  it("valida o contrato antes de chamar a RPC e persiste o evento", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { message_id: "m-1", conversation_id: "c-1" },
      error: null,
    });
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    const persisted = await connector.handleInbound(makeEvent());

    expect(persisted.id).toBe("m-1");
    expect(persisted.conversation_id).toBe("c-1");
    expect(persisted.direction).toBe("inbound");
    expect(persisted.external_message_id).toBe("msg-1");
    expect(persisted.content).toBe("Olá");
    expect(rpc).toHaveBeenCalledWith("ingest_baileys_message", expect.objectContaining({
      p_connection_id: CONNECTION_ID,
      p_external_message_id: "msg-1",
      p_direction: "inbound",
      p_customer_phone: "+5511999999999",
      p_sent_at: "2026-12-01T10:00:00.000Z",
    }));
  });

  it("rejeita eventos inválidos sem chamar a RPC", async () => {
    const rpc = vi.fn();
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    // customer_phone sem DDI é inválido pelo contrato.
    await expect(
      connector.handleInbound(makeEvent({ customer_phone: "11999999999" })),
    ).rejects.toThrow("contrato");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("mapeia metadados de mídia para a RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { message_id: "m-2", conversation_id: "c-2" },
      error: null,
    });
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    const persisted = await connector.handleInbound(
      makeEvent({
        message_type: "image",
        content: "Foto",
        media: { mime_type: "image/png", filename: "a.png", size_bytes: 100 },
      }),
    );

    expect(persisted.message_type).toBe("image");
    expect(persisted.media_filename).toBe("a.png");
    expect(rpc).toHaveBeenCalledWith(
      "ingest_baileys_message",
      expect.objectContaining({
        p_message_type: "image",
        p_media_mime_type: "image/png",
        p_media_filename: "a.png",
        p_media_size_bytes: 100,
      }),
    );
  });

  it("lança erro quando a RPC retorna resposta inválida", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    await expect(connector.handleInbound(makeEvent())).rejects.toThrow(
      "Resposta inválida",
    );
  });

  it("lança erro quando a RPC do Supabase falha", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "boom" },
    });
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    await expect(connector.handleInbound(makeEvent())).rejects.toThrow(
      "Ingestão no Supabase falhou",
    );
  });

  it("deriva a organização no servidor e nunca envia JID/cliente arbitrário", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { message_id: "m-9", conversation_id: "c-9" },
      error: null,
    });
    const connector = new SupabaseIngestConnector(makeSupabase(rpc), CONNECTION_ID);

    await connector.handleInbound(makeEvent({ customer_phone: "+5521900000001" }));

    const payload = rpc.mock.calls[0]![1] as Record<string, unknown>;
    // A organização vem do banco (RPC), não do evento: só o connection_id é enviado.
    expect(payload.p_connection_id).toBe(CONNECTION_ID);
    expect(payload.p_direction).toBe("inbound");
    expect(payload.p_customer_phone).toBe("+5521900000001");
    expect(payload).not.toHaveProperty("organization_id");
  });
});
