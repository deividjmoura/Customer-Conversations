// =====================================================================
// Camada de integração WhatsApp — CONTRATO APENAS.
//
// `WhatsAppConnector` é a interface que qualquer conector externo
// (Baileys, WPPConnect, Cloud API) deverá implementar no futuro.
// A aplicação consome apenas estes métodos, jamais a biblioteca
// subjacente — isso mantém o frontend e o banco desacoplados.
//
// Nenhuma implementação concreta é fornecida nesta etapa.
// =====================================================================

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
  /** Identificador do provedor. */
  readonly provider: string;

  /**
   * Recebe um evento normalizado e o persiste (criando cliente,
   * conversa e mensagem conforme necessário). A implementação
   * concreta será adicionada na fase de integração real.
   */
  handleInbound(event: NormalizedInboundEvent): Promise<PersistedMessage>;
}

// Ponto de extensão documentado para o futuro conector:
//   export class BaileysConnector implements WhatsAppConnector { ... }
//   export class WppConnectConnector implements WhatsAppConnector { ... }
//   export class CloudApiConnector implements WhatsAppConnector { ... }

export const WHATSAPP_INTEGRATION_NOTE =
  "A integração real com o WhatsApp será implementada em etapa futura. " +
  "Nenhum conector está ativo e nenhuma conexão é simulada.";
