// Contrato normalizado entre o serviço Baileys e o domínio da aplicação.
// A sessão WhatsApp e a biblioteca Baileys permanecem fora do processo Next.js.

export type WhatsAppProvider = "baileys" | "unknown";

export interface NormalizedInboundEvent {
  provider: WhatsAppProvider;
  external_message_id: string;
  customer_phone: string;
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
  timestamp: string;
}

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

export function validateInboundEvent(input: unknown): NormalizedInboundEvent | null {
  if (!input || typeof input !== "object") return null;
  const e = input as Record<string, unknown>;
  const timestamp = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;

  if (
    typeof e.external_message_id !== "string" ||
    e.external_message_id.trim().length === 0 ||
    e.external_message_id.length > 200 ||
    typeof e.customer_phone !== "string" ||
    !/^\+[1-9]\d{7,14}$/.test(e.customer_phone) ||
    typeof e.connection_phone !== "string" ||
    !/^\+[1-9]\d{7,14}$/.test(e.connection_phone) ||
    !Number.isFinite(timestamp) ||
    !["text", "image", "audio", "video", "document"].includes(e.message_type as string)
  ) {
    return null;
  }

  return {
    provider: e.provider === "baileys" ? "baileys" : "unknown",
    external_message_id: e.external_message_id,
    customer_phone: e.customer_phone,
    connection_phone: e.connection_phone,
    message_type: e.message_type as NormalizedInboundEvent["message_type"],
    content: typeof e.content === "string" ? e.content.slice(0, 65_536) : null,
    media: e.media && typeof e.media === "object"
      ? e.media as NormalizedInboundEvent["media"]
      : null,
    sender_name: typeof e.sender_name === "string" ? e.sender_name.slice(0, 120) : null,
    timestamp: new Date(timestamp).toISOString(),
  };
}
