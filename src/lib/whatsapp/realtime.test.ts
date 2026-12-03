import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { subscribeConversationRealtime } from "./realtime";
import type { Message } from "@/lib/types";

/**
 * Simula o fluxo de canais do cliente Supabase para o Realtime,
 * registrando o canal criado e o unsubscribe para evitar leaks.
 */
function makeSupabase() {
  type FakeChannel = {
    name: string;
    on: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
    unsubscribe: ReturnType<typeof vi.fn>;
  };
  const channels = new Map<string, FakeChannel>();

  const channel = vi.fn((name: string) => {
    const c: FakeChannel = {
      name,
      on: vi.fn(() => c),
      subscribe: vi.fn(() => {
        c.unsubscribe = vi.fn();
        return c;
      }),
      unsubscribe: vi.fn(),
    };
    channels.set(name, c);
    return c;
  });
  const removeChannel = vi.fn();

  const supabase = { channel, removeChannel } as unknown as SupabaseClient;
  return { supabase, channels, removeChannel };
}

const baseMessage = (overrides: Partial<Message> = {}): Message => ({
  id: "m-1",
  organization_id: "org-1",
  conversation_id: "conv-1",
  external_message_id: "ext-1",
  direction: "inbound",
  message_type: "text",
  content: "Olá",
  media_url: null,
  media_mime_type: null,
  media_filename: null,
  media_size_bytes: null,
  status: null,
  sender_name: "Cliente",
  sent_at: "2026-12-01T10:00:00.000Z",
  created_at: "2026-12-01T10:00:00.000Z",
  ...overrides,
});

describe("subscribeConversationRealtime", () => {
  it("cria um canal por conversation_id e retorna unsubscribe que remove o canal", () => {
    const { supabase, channels, removeChannel } = makeSupabase();
    const onMessage = vi.fn();

    const unsubscribe = subscribeConversationRealtime(supabase, "conv-1", onMessage);

    expect(channels.has("conversation:conv-1")).toBe(true);
    const ch = channels.get("conversation:conv-1")!;
    expect(ch.subscribe).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });

  it("não cria canais cross-org: usa apenas conversation_id no filter do postgres_changes", () => {
    const { supabase, channels } = makeSupabase();
    subscribeConversationRealtime(supabase, "conv-1", vi.fn());

    const ch = channels.get("conversation:conv-1")!;
    expect(ch.on).toHaveBeenCalledWith(
      "postgres_changes",
      expect.objectContaining({
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: "conversation_id=eq.conv-1",
      }),
      expect.any(Function),
    );
  });

  it("chama o handler ao receber um INSERT com a nova mensagem", () => {
    const { supabase, channels } = makeSupabase();
    const onMessage = vi.fn();
    subscribeConversationRealtime(supabase, "conv-1", onMessage);

    const ch = channels.get("conversation:conv-1")!;
    const callback = ch.on.mock.calls[0]![2] as (payload: unknown) => void;
    const message = baseMessage();
    callback({ new: message });

    expect(onMessage).toHaveBeenCalledWith(message);
  });

  it("reflete eventos UPDATE em messages (ex.: mídia pronta ou status de entrega) sem duplicar INSERT", () => {
    const { supabase, channels } = makeSupabase();
    const onInsert = vi.fn();
    const onUpdate = vi.fn();
    subscribeConversationRealtime(supabase, "conv-1", onInsert, onUpdate);

    const ch = channels.get("conversation:conv-1")!;
    expect(ch.on).toHaveBeenCalledWith(
      "postgres_changes",
      expect.objectContaining({
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: "conversation_id=eq.conv-1",
      }),
      expect.any(Function),
    );

    const updateCall = ch.on.mock.calls.find(
      (call) => (call[1] as { event?: string })?.event === "UPDATE",
    );
    const updateCallback = updateCall![2] as (payload: unknown) => void;
    const updatedMessage = baseMessage({ media_download_status: "ready" });
    updateCallback({ new: updatedMessage });

    expect(onUpdate).toHaveBeenCalledWith(updatedMessage);
    expect(onInsert).not.toHaveBeenCalled();
  });
});
