/**
 * Confirma no servidor a leitura de uma conversa e devolve o contador
 * persistido. Respostas HTTP de erro não podem ser tratadas como sucesso:
 * isso deixaria o badge zerado apenas no estado otimista do navegador.
 */
export async function markConversationRead(
  conversationId: string,
  fetcher: typeof fetch = fetch,
  connectionId?: string,
): Promise<number> {
  const response = await fetcher(`/api/conversations/${encodeURIComponent(conversationId)}/read`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(connectionId ? { "x-whatsapp-connection-id": connectionId } : {}) },
    body: "{}",
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Não foi possível confirmar a leitura da conversa.");
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") {
    throw new Error("Resposta inválida ao confirmar a leitura da conversa.");
  }

  const result = payload as { conversationId?: unknown; unreadCount?: unknown };
  if (
    result.conversationId !== conversationId ||
    !Number.isInteger(result.unreadCount) ||
    (result.unreadCount as number) < 0
  ) {
    throw new Error("Resposta inválida ao confirmar a leitura da conversa.");
  }

  return result.unreadCount as number;
}
