// Contrato de domínio para eventos de WhatsApp normalizados.
// A implementação Baileys roda como serviço independente em whatsapp-service/;
// o Next.js não importa nem mantém sockets WhatsApp.

import type { NormalizedInboundEvent } from "./types";

export interface PersistedMessage {
  id: string;
  conversation_id: string;
  external_message_id: string;
  direction: "inbound" | "outbound";
  message_type: NormalizedInboundEvent["message_type"];
  content: string | null;
  media_url: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  media_size_bytes: number | null;
  sender_name: string | null;
  sent_at: string;
}

export interface WhatsAppConnector {
  readonly provider: "baileys";
  handleInbound(event: NormalizedInboundEvent): Promise<PersistedMessage>;
}

export const WHATSAPP_INTEGRATION_NOTE =
  "A conexão é mantida pelo serviço Baileys independente; a aplicação web apenas consulta os dados persistidos.";
