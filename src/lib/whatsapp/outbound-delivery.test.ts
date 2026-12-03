import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/types";
import {
  classifySendResponse,
  createOptimisticOutboundMessage,
  findPersistedOutbound,
  isOutboundDeliveryStatus,
  newIdempotencyKey,
  withoutOptimistic,
} from "./outbound-delivery";

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "m-1",
    organization_id: "org-1",
    conversation_id: "conv-1",
    external_message_id: null,
    direction: "outbound",
    message_type: "text",
    content: "olá",
    media_url: null,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    status: "sent",
    sender_name: null,
    sent_at: "2026-12-03T10:00:00.000Z",
    created_at: "2026-12-03T10:00:00.000Z",
    ...overrides,
  };
}

describe("isOutboundDeliveryStatus", () => {
  it("aceita apenas os três estados do contrato", () => {
    expect(isOutboundDeliveryStatus("completed")).toBe(true);
    expect(isOutboundDeliveryStatus("persist_pending")).toBe(true);
    expect(isOutboundDeliveryStatus("ambiguous")).toBe(true);
    expect(isOutboundDeliveryStatus("failed")).toBe(false);
    expect(isOutboundDeliveryStatus(undefined)).toBe(false);
    expect(isOutboundDeliveryStatus(42)).toBe(false);
  });
});

describe("newIdempotencyKey", () => {
  it("gera chaves únicas e utilizáveis como uuid", () => {
    const keys = new Set(Array.from({ length: 50 }, () => newIdempotencyKey()));
    expect(keys.size).toBe(50);
    for (const key of keys) {
      expect(key.length).toBeGreaterThan(8);
      expect(key.length).toBeLessThanOrEqual(200);
    }
  });
});

describe("classifySendResponse", () => {
  it("200 com completed é o fluxo clássico", () => {
    const outcome = classifySendResponse(200, {
      accepted: true,
      messageId: "outbound-1",
      deliveryStatus: "completed",
    });
    expect(outcome).toEqual({
      ok: true,
      deliveryStatus: "completed",
      messageId: "outbound-1",
      outboxId: null,
      deduplicated: false,
      error: null,
    });
  });

  it("202 persist_pending e ambiguous são aceitos (nunca falha)", () => {
    for (const deliveryStatus of ["persist_pending", "ambiguous"] as const) {
      const outcome = classifySendResponse(202, {
        accepted: true,
        messageId: "outbound-2",
        outboxId: "outbox-2",
        deliveryStatus,
        deduplicated: true,
      });
      expect(outcome.ok).toBe(true);
      expect(outcome.deliveryStatus).toBe(deliveryStatus);
      expect(outcome.outboxId).toBe("outbox-2");
      expect(outcome.deduplicated).toBe(true);
    }
  });

  it("servidor antigo: 200 sem deliveryStatus = completed; 202 = conservador", () => {
    expect(
      classifySendResponse(200, { accepted: true, messageId: "m" }).deliveryStatus,
    ).toBe("completed");
    expect(
      classifySendResponse(202, { accepted: true, messageId: "m" }).deliveryStatus,
    ).toBe("persist_pending");
  });

  it("falha real preserva a mensagem específica do serviço", () => {
    const outcome = classifySendResponse(409, {
      error: "A conta WhatsApp selecionada não está conectada.",
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toContain("não está conectada");
    expect(outcome.messageId).toBeNull();
  });

  it("502 sem corpo vira mensagem genérica de confirmação", () => {
    const outcome = classifySendResponse(502, {});
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
  });
});

describe("bolha otimista", () => {
  it("createOptimisticOutboundMessage usa id sintético e marca pendingSync", () => {
    const optimistic = createOptimisticOutboundMessage({
      conversationId: "conv-1",
      idempotencyKey: "key-1",
      text: "olá",
    });
    expect(optimistic.id).toBe("pending-key-1");
    expect(optimistic.direction).toBe("outbound");
    expect(optimistic.pendingSync).toBe(true);
    expect(optimistic.content).toBe("olá");
    expect(optimistic.external_message_id).toBeNull();
  });

  it("findPersistedOutbound casa pelo external_message_id do envio", () => {
    const messages = [
      message({ id: "a", external_message_id: "other", direction: "inbound" }),
      message({ id: "b", external_message_id: "outbound-9" }),
    ];
    expect(findPersistedOutbound(messages, "outbound-9")?.id).toBe("b");
    expect(findPersistedOutbound(messages, "missing")).toBeNull();
    // inbound com o mesmo id externo não confunde o casamento.
    expect(
      findPersistedOutbound([message({ id: "c", external_message_id: "x", direction: "inbound" })], "x"),
    ).toBeNull();
  });

  it("withoutOptimistic remove apenas a bolha sintética da ação", () => {
    const optimistic = createOptimisticOutboundMessage({
      conversationId: "conv-1",
      idempotencyKey: "key-1",
      text: "olá",
    });
    const persisted = message({ id: "real", external_message_id: "outbound-1" });
    const merged = withoutOptimistic([optimistic, persisted], "key-1");
    expect(merged.map((m) => m.id)).toEqual(["real"]);
    // Outra ação otimista não é tocada.
    const other = createOptimisticOutboundMessage({
      conversationId: "conv-1",
      idempotencyKey: "key-2",
      text: "olá",
    });
    expect(withoutOptimistic([optimistic, other], "key-1").map((m) => m.id)).toEqual([
      "pending-key-2",
    ]);
  });
});