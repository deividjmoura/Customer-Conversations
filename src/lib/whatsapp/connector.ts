// Contrato de domínio para eventos de WhatsApp normalizados.
// A implementação Baileys roda como serviço independente em whatsapp-service/;
// o Next.js não importa nem mantém sockets WhatsApp.
//
// `SupabaseIngestConnector` é a implementação do contrato que persiste
// eventos normalizados via RPC restrita (`ingest_baileys_message`) no
// Supabase. A organização é derivada da conexão autorizada no banco,
// nunca confiada ao evento. A RPC valida a conexão e o seller.

import type { SupabaseClient } from "@supabase/supabase-js";
import { validateInboundEvent } from "./types";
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

/**
 * Resultado da RPC `ingest_baileys_message`. A RPC retorna
 * `{ message_id, conversation_id }`.
 */
interface IngestRpcResult {
  message_id: string;
  conversation_id: string;
}

export class SupabaseIngestConnector implements WhatsAppConnector {
  readonly provider = "baileys" as const;

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly connectionId: string,
  ) {}

  async handleInbound(event: NormalizedInboundEvent): Promise<PersistedMessage> {
    // Validação do contrato antes de qualquer chamada ao banco.
    const normalized = validateInboundEvent(event);
    if (!normalized) {
      throw new Error("Evento de WhatsApp inválido (contrato não respeitado).");
    }

    const { data, error } = await this.supabase.rpc("ingest_baileys_message", {
      p_connection_id: this.connectionId,
      p_external_message_id: normalized.external_message_id,
      p_direction: "inbound",
      p_message_type: normalized.message_type,
      p_content: normalized.content,
      p_customer_phone: normalized.customer_phone,
      p_customer_name: normalized.sender_name,
      p_sender_name: normalized.sender_name,
      p_sent_at: normalized.timestamp,
      p_media_mime_type: normalized.media?.mime_type ?? null,
      p_media_filename: normalized.media?.filename ?? null,
      p_media_size_bytes: normalized.media?.size_bytes ?? null,
    });

    if (error) {
      console.error("WhatsApp inbound ingest failed.", {
        code: error.message?.slice(0, 80),
      });
      throw new Error("Ingestão no Supabase falhou.");
    }

    const result = (data ?? null) as IngestRpcResult | null;
    if (!result?.message_id || !result?.conversation_id) {
      throw new Error("Resposta inválida da RPC de ingestão.");
    }

    return {
      id: result.message_id,
      conversation_id: result.conversation_id,
      external_message_id: normalized.external_message_id,
      direction: "inbound",
      message_type: normalized.message_type,
      content: normalized.content ?? null,
      media_url: null,
      media_mime_type: normalized.media?.mime_type ?? null,
      media_filename: normalized.media?.filename ?? null,
      media_size_bytes: normalized.media?.size_bytes ?? null,
      sender_name: normalized.sender_name ?? null,
      sent_at: normalized.timestamp,
    };
  }
}
