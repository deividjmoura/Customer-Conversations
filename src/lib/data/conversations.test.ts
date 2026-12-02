import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "@/lib/types";

const { createClientMock, supabaseMock, getDataModeMock, getDemoMessagesMock } = vi.hoisted(() => {
  const supabase = {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: { getUser: vi.fn() },
  };
  return {
    createClientMock: vi.fn(),
    supabaseMock: supabase,
    getDataModeMock: vi.fn((): string => "supabase"),
    getDemoMessagesMock: vi.fn(),
  };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("@/lib/supabase/config", () => ({ getDataMode: getDataModeMock }));
vi.mock("./demo-data", () => ({ getDemoDashboardData: vi.fn(), getDemoMessages: getDemoMessagesMock }));
vi.mock("./connections", () => ({ getConnectionOverview: vi.fn() }));

import { getConversationMessages } from "./conversations";

function message(id: string, sentAt: string): Message {
  return {
    id,
    organization_id: "org-1",
    conversation_id: "conversation-1",
    external_message_id: `ext-${id}`,
    direction: "inbound",
    message_type: "text",
    content: id,
    media_url: null,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    status: null,
    sender_name: null,
    sent_at: sentAt,
    created_at: sentAt,
  };
}

describe("getConversationMessages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDataModeMock.mockReturnValue("supabase");
    getDemoMessagesMock.mockReset();
    supabaseMock.rpc.mockResolvedValue({ error: { message: "audit unavailable" } });
    createClientMock.mockResolvedValue(supabaseMock);
  });

  it("pagina o modo demo por (sent_at, id) sem pular mensagens com o mesmo horário", async () => {
    const timestamp = "2026-12-02T12:00:00.000Z";
    const rows = [
      message("00000000-0000-4000-8000-000000000001", timestamp),
      message("00000000-0000-4000-8000-000000000002", timestamp),
      message("00000000-0000-4000-8000-000000000003", timestamp),
    ];
    getDataModeMock.mockReturnValue("demo");
    getDemoMessagesMock.mockReturnValue(rows);

    const secondPage = await getConversationMessages("conversation-1", {
      limit: 1,
      before: timestamp,
      beforeId: "00000000-0000-4000-8000-000000000003",
    });

    expect(secondPage.messages.map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000002",
    ]);
    expect(secondPage.hasMore).toBe(true);
    expect(secondPage.nextBeforeId).toBe("00000000-0000-4000-8000-000000000002");

    const thirdPage = await getConversationMessages("conversation-1", {
      limit: 1,
      before: secondPage.nextBefore,
      beforeId: secondPage.nextBeforeId,
    });

    expect(thirdPage.messages.map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000001",
    ]);
    expect(thirdPage.hasMore).toBe(false);
  });

  it("exclui horários iguais quando o cursor não informa beforeId, como a RPC do Supabase", async () => {
    const timestamp = "2026-12-02T12:00:00.000Z";
    const rows = [
      message("00000000-0000-4000-8000-000000000001", "2026-12-02T11:59:00.000Z"),
      message("00000000-0000-4000-8000-000000000002", timestamp),
    ];
    getDataModeMock.mockReturnValue("demo");
    getDemoMessagesMock.mockReturnValue(rows);

    const result = await getConversationMessages("conversation-1", {
      before: timestamp,
      beforeId: null,
    });

    expect(result.messages.map((item) => item.id)).toEqual([
      "00000000-0000-4000-8000-000000000001",
    ]);
  });

  it("não bloqueia a leitura quando a auditoria falha", async () => {
    supabaseMock.rpc.mockImplementation((name: string) =>
      name === "list_conversation_messages"
        ? Promise.resolve({ data: [message("m2", "2026-01-02T10:00:00.000Z"), message("m1", "2026-01-01T10:00:00.000Z")], error: null })
        : Promise.resolve({ error: { message: "audit unavailable" } }),
    );

    const result = await getConversationMessages("conversation-1");
    expect(result.error).toBeNull();
    expect(result.messages.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(supabaseMock.rpc).toHaveBeenCalledWith("record_admin_access", {
      p_conversation_id: "conversation-1",
      p_action: "view",
    });
  });

  it("retorna mensagens mesmo quando a auditoria lança exceção", async () => {
    supabaseMock.rpc.mockImplementation((name: string) => {
      if (name === "record_admin_access") return Promise.reject(new Error("network failure"));
      return Promise.resolve({ data: [message("m1", "2026-01-01T10:00:00.000Z")], error: null });
    });
    const result = await getConversationMessages("conversation-2");
    expect(result.error).toBeNull();
    expect(result.messages).toHaveLength(1);
  });

  it("não bloqueia a leitura quando a auditoria fica pendente", async () => {
    supabaseMock.rpc.mockImplementation((name: string) => {
      if (name === "record_admin_access") return new Promise(() => {});
      return Promise.resolve({ data: [message("m1", "2026-01-01T10:00:00.000Z")], error: null });
    });
    const result = await getConversationMessages("conversation-3");
    expect(result.error).toBeNull();
    expect(result.messages).toHaveLength(1);
    expect(supabaseMock.rpc).toHaveBeenCalledWith("record_admin_access", {
      p_conversation_id: "conversation-3",
      p_action: "view",
    });
  });

  it("pagina por cursor e sinaliza que há mais mensagens", async () => {
    const rows = [
      message("m4", "2026-01-04T10:00:00.000Z"),
      message("m3", "2026-01-03T10:00:00.000Z"),
      message("m2", "2026-01-02T10:00:00.000Z"),
    ];
    supabaseMock.rpc.mockImplementation((name: string) =>
      name === "list_conversation_messages"
        ? Promise.resolve({ data: rows, error: null })
        : Promise.resolve({ error: null }),
    );

    const result = await getConversationMessages("conversation-1", {
      limit: 2,
      before: "2026-01-05T00:00:00.000Z",
      beforeId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });

    expect(supabaseMock.rpc).toHaveBeenCalledWith("list_conversation_messages", {
      p_conversation_id: "conversation-1",
      p_limit: 3,
      p_before_sent_at: "2026-01-05T00:00:00.000Z",
      p_before_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    expect(result.messages.map((item) => item.id)).toEqual(["m3", "m4"]);
    expect(result.hasMore).toBe(true);
    expect(result.nextBefore).toBe("2026-01-03T10:00:00.000Z");
    expect(result.nextBeforeId).toBe("m3");
  });

  it("limita o tamanho da página ao máximo permitido", async () => {
    supabaseMock.rpc.mockImplementation((name: string) =>
      name === "list_conversation_messages"
        ? Promise.resolve({ data: [], error: null })
        : Promise.resolve({ error: null }),
    );
    await getConversationMessages("conversation-1", { limit: 9999 });
    expect(supabaseMock.rpc).toHaveBeenCalledWith(
      "list_conversation_messages",
      expect.objectContaining({ p_limit: 201 }),
    );
  });

  it("traduz conversa inexistente em mensagem clara", async () => {
    supabaseMock.rpc.mockImplementation((name: string) =>
      name === "list_conversation_messages"
        ? Promise.resolve({ data: null, error: { message: "conversation_not_found" } })
        : Promise.resolve({ error: null }),
    );
    const result = await getConversationMessages("missing");
    expect(result.error).toBe("Conversa não encontrada.");
    expect(result.messages).toEqual([]);
  });
});
