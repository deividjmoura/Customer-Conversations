// =====================================================================
// CONTRATOS DA INTEGRAÇÃO WHATSAPP (apenas a camada de contrato).
//
// A aplicação NÃO implementa, nesta etapa, nenhuma conexão real com
// o WhatsApp (nem Baileys, nem WPPConnect, nem a Cloud API). Estes
// tipos definem a "língua" que um conector externo futuro deverá
// falar, para que o frontend e a base de dados não dependam de
// nenhuma biblioteca específica.
//
// Quando o conector estiver pronto, ele deve:
//   1. Receber eventos do provedor (webhook / polling).
//   2. Normalizá-los para `NormalizedInboundEvent` (abaixo).
//   3. Persistir via repositório (ver connector.ts), gravando em
//      `messages` / `conversations` / `customers`.
// =====================================================================

export type WhatsAppProvider = "baileys" | "wppconnect" | "cloud-api" | "unknown";

/**
 * Evento normalizado de mensagem recebida. Independentemente do
 * provedor original, o conector deve produzir este formato.
 */
export interface NormalizedInboundEvent {
  provider: WhatsAppProvider;
  /** id estável da mensagem no provedor (evita duplicidade). */
  external_message_id: string;
  /** Telefone do cliente (E.164 ou formato conhecido). */
  customer_phone: string;
  /** Telefone da conta conectada que recebeu a mensagem. */
  connection_phone: string;
  message_type: "text" | "image" | "audio" | "video" | "document";
  content?: string | null;
  media?: {
    url?: string | null;
    mime_type?: string | null;
    filename?: string | null;
    size_bytes?: number | null;
  } | null;
  sender_name?: string | null;
  /** ISO 8601 */
  timestamp: string;
}

/**
 * Evento de mudança de status de conexão (opcional, para UI).
 */
export interface ConnectionStatusEvent {
  provider: WhatsAppProvider;
  connection_phone: string;
  status: "connected" | "disconnected" | "pending" | "error";
  timestamp: string;
}

export type WhatsAppEvent = NormalizedInboundEvent | ConnectionStatusEvent;

export function isInboundEvent(e: WhatsAppEvent): e is NormalizedInboundEvent {
  return "customer_phone" in e && "external_message_id" in e;
}

/**
 * Validação mínima de um evento de entrada normalizado.
 * Aceita apenas o contrato — não valida provedor específico.
 */
export function validateInboundEvent(input: unknown): NormalizedInboundEvent | null {
  if (!input || typeof input !== "object") return null;
  const e = input as Record<string, unknown>;

  if (
    typeof e.external_message_id !== "string" ||
    e.external_message_id.trim().length === 0 ||
    typeof e.customer_phone !== "string" ||
    e.customer_phone.trim().length === 0 ||
    typeof e.connection_phone !== "string" ||
    e.connection_phone.trim().length === 0 ||
    typeof e.timestamp !== "string" ||
    e.timestamp.trim().length === 0 ||
    !["text", "image", "audio", "video", "document"].includes(e.message_type as string)
  ) {
    return null;
  }

  return {
    provider: (e.provider as WhatsAppProvider) ?? "unknown",
    external_message_id: e.external_message_id,
    customer_phone: e.customer_phone,
    connection_phone: e.connection_phone,
    message_type: e.message_type as NormalizedInboundEvent["message_type"],
    content: typeof e.content === "string" ? e.content : null,
    media:
      e.media && typeof e.media === "object"
        ? (e.media as NormalizedInboundEvent["media"])
        : null,
    sender_name: typeof e.sender_name === "string" ? e.sender_name : null,
    timestamp: e.timestamp,
  };
}
