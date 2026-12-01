// =====================================================================
// Helper de Realtime (opcional, para refletir novas mensagens na UI).
//
// O suporte ao Realtime depende de um projeto Supabase real. A camada
// aqui fica desacoplada: subscribe apenas às mudanças nas mensagens
// das conversas visíveis e atualiza a interface. A demonstração local
// (demo mode) não usa Realtime.
// =====================================================================

import type { Message } from "@/lib/types";

export type RealtimeMessageHandler = (message: Message) => void;

/**
 * Insere os listeners de canal do Realtime. Os eventos podem chegar
 * de dois caminhos (combinados para evitar duplicação):
 *   1. INSERT em `messages`.
 *   2. UPDATE em `conversations` (novo `last_message_at`).
 *
 * Retorna uma função de cancelamento (unsubscribe).
 */
export function subscribeConversationRealtime(
  conversationId: string,
  onMessage: RealtimeMessageHandler,
): () => void {
  // Ponto de extensão: a inscrição real depende da chave do cliente
  // do Supabase (createClient). Para evitar carregar o cliente do
  // navegador neste helper isolado, a wiring é feita pelo component
  // onde o cliente já existe. A função decancelamento é a contracto.
  //
  // Implementação futura (com um conector real):
  //   const channel = supabase
  //     .channel(`conversation:${conversationId}`)
  //     .on(
  //       "postgres_changes",
  //       { event: "INSERT", schema: "public", table: "messages",
  //          filter: `conversation_id=eq.${conversationId}` },
  //       (payload) => onMessage(payload.new as Message)
  //     )
  //     .subscribe();
  //   return () => { void channel.unsubscribe(); };
  void conversationId;
  return () => {};
}
