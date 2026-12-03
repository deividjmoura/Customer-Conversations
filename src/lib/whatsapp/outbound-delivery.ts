import type { Message } from "@/lib/types";

/**
 * Contrato de entrega do padrão Outbox (whatsapp-service + migration 0032).
 *
 * - `completed`: mensagem enviada E persistida — comportamento clássico.
 * - `persist_pending`: mensagem enviada e confirmada pelo WhatsApp, mas a
 *   gravação no banco ficou adiada (o worker a conclui depois). O envio
 *   ACONTECEU: nunca tratar como falha nem oferecer reenvio.
 * - `ambiguous`: o desfecho do disparo é desconhecido (timeout de rede). O
 *   reconciliador confirma pelo histórico antes de decidir; reenviar agora
 *   arriscaria duplicidade, então a UI também fica passiva e mostra o estado
 *   "sincronizando".
 */
export type OutboundDeliveryStatus = "completed" | "persist_pending" | "ambiguous";

export interface SendOutcome {
  ok: boolean;
  deliveryStatus: OutboundDeliveryStatus;
  messageId: string | null;
  outboxId: string | null;
  deduplicated: boolean;
  error: string | null;
}

const DELIVERY_STATUSES: readonly string[] = ["completed", "persist_pending", "ambiguous"];

export function isOutboundDeliveryStatus(value: unknown): value is OutboundDeliveryStatus {
  return typeof value === "string" && DELIVERY_STATUSES.includes(value);
}

/**
 * Chave de idempotência por ação do operador: uma por tentativa de envio no
 * composer. O mesmo texto reenviado à mão gera uma chave nova; um retry da
 * MESMA chamada reutiliza a mesma chave (o serviço deduplica pelo outbox).
 */
export function newIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  // Fallback para ambientes sem Web Crypto: aleatório + tempo (colide
  // apenas em cliques simultâneos no mesmo cliente, caso já excepcional).
  return `send-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Interpreta a resposta da rota `/api/conversations/[id]/messages`. */
export function classifySendResponse(
  status: number,
  body: {
    accepted?: unknown;
    messageId?: unknown;
    outboxId?: unknown;
    deliveryStatus?: unknown;
    deduplicated?: unknown;
    error?: unknown;
  },
): SendOutcome {
  const accepted = status === 200 || status === 202;
  if (
    !accepted ||
    body.accepted !== true ||
    typeof body.messageId !== "string"
  ) {
    return {
      ok: false,
      deliveryStatus: "completed",
      messageId: null,
      outboxId: null,
      deduplicated: false,
      error:
        typeof body.error === "string" && body.error
          ? body.error
          : "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
    };
  }
  return {
    ok: true,
    // Sem deliveryStatus explícito (servidor antigo) 200 = completo; 202
    // sem status assumimos o estado conservador "sincronizando".
    deliveryStatus: isOutboundDeliveryStatus(body.deliveryStatus)
      ? body.deliveryStatus
      : status === 200
        ? "completed"
        : "persist_pending",
    messageId: body.messageId,
    outboxId: typeof body.outboxId === "string" ? body.outboxId : null,
    deduplicated: body.deduplicated === true,
    error: null,
  };
}

/**
 * Mensagem otimista exibida enquanto o outbox confirma a gravação. Usa um
 * id sintético (`pending-<key>`) que colide apenas consigo mesma: quando a
 * linha real chega (polling/Realtime), a original é substituída pelo
 * casamento por `external_message_id`.
 */
export function createOptimisticOutboundMessage({
  conversationId,
  idempotencyKey,
  text,
}: {
  conversationId: string;
  idempotencyKey: string;
  text: string;
}): Message {
  const now = new Date().toISOString();
  return {
    id: `pending-${idempotencyKey}`,
    organization_id: "",
    conversation_id: conversationId,
    external_message_id: null,
    direction: "outbound",
    message_type: "text",
    content: text,
    media_url: null,
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    status: null,
    sender_name: null,
    sent_at: now,
    created_at: now,
    pendingSync: true,
  };
}

/**
 * Localiza a linha persistida correspondente a um envio aceito: o serviço
 * devolve `messageId` (a chave externa/ID Baileys) e a linha gravada traz o
 * mesmo valor em `external_message_id`.
 */
export function findPersistedOutbound(
  messages: Message[],
  externalMessageId: string,
): Message | null {
  for (const message of messages) {
    if (
      message.direction === "outbound" &&
      message.external_message_id !== null &&
      message.external_message_id === externalMessageId
    ) {
      return message;
    }
  }
  return null;
}

/** Remove as bolhas otimistas de um lote (usado quando a real chega). */
export function withoutOptimistic(messages: Message[], idempotencyKey: string): Message[] {
  const syntheticId = `pending-${idempotencyKey}`;
  return messages.filter((message) => message.id !== syntheticId);
}