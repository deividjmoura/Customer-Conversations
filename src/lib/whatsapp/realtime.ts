// =====================================================================
// Helper de Realtime para refletir novas mensagens na interface.
//
// A entrega em tempo real depende do projeto Supabase real (publicação
// `supabase_realtime` já inclui `messages` e `conversations` — migration
// 0005). O isolamento por organização é garantido pela RLS: as políticas
// de `messages`/`conversations` usam `organization_id = current_org_id()`,
// então o cliente do navegador (anon/authenticated) só recebe linhas da
// sua própria organização. O helper não trust a conversa/org do evento:
// subscreve apenas por `conversation_id` e delega o filtro de org ao RLS.
//
// A assinatura recebe o cliente Supabase já criado pelo componente, evitando
// carregar o cliente do navegador neste helper isolado e mantendo a wiring
// sob controle do ponto de uso.
// =====================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Message } from "@/lib/types";

export type RealtimeMessageHandler = (message: Message) => void;
export type RealtimeDeleteHandler = (message: Partial<Message>) => void;
export type RealtimeStatusHandler = (status: string) => void;

export interface ConversationRealtimeCallbacks {
  onDelete?: RealtimeDeleteHandler;
  onStatus?: RealtimeStatusHandler;
}

/**
 * Insere os listeners de canal do Realtime para uma conversa e retorna
 * uma função de cancelamento.
 *
 * Escuta INSERT em `messages` filtrado por `conversation_id`. O canal é
 * criado uma única vez por chamada e o unsubscribe desmonta o canal,
 * evitando listeners duplicados e leak de subscription.
 *
 * Não subscreve canais cross-org: o RLS do cliente do navegador já filtra
 * por `organization_id`, e o canal é parametrizado apenas pelo
 * `conversation_id` dessa conversa.
 */
export function subscribeConversationRealtime(
  supabase: SupabaseClient,
  conversationId: string,
  onMessage: RealtimeMessageHandler,
  onMessageUpdate?: RealtimeMessageHandler,
  callbacks: ConversationRealtimeCallbacks = {},
): () => void {
  const updateHandler = onMessageUpdate ?? onMessage;
  const channel = supabase
    .channel(`conversation:${conversationId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const message = payload.new as Message;
        onMessage(message);
      },
    )
    .on(
      "postgres_changes",
      {
        event: "DELETE",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        callbacks.onDelete?.(payload.old as Partial<Message>);
      },
    )
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "messages",
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const message = payload.new as Message;
        updateHandler(message);
      },
    )
    .subscribe((status) => callbacks.onStatus?.(status));

  return () => {
    void supabase.removeChannel(channel);
  };
}
