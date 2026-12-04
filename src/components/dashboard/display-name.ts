import { prettyPhone } from "@/lib/design";
import { normalizeConversationContactName } from "@/lib/whatsapp/contact-name";
import type { ConversationSummary } from "@/lib/types";

type ConversationIdentity = Pick<
  ConversationSummary,
  "customer_name" | "chat_name" | "customer_phone" | "chat_type"
>;

const CHAT_TYPE_FALLBACK: Record<NonNullable<ConversationSummary["chat_type"]>, string> = {
  direct: "Contato sem nome",
  group: "Grupo sem nome",
  broadcast: "Transmissão sem nome",
};

/**
 * Nome de exibição de uma conversa com fallback completo (contrato alinhado
 * com a Frente C/#88): `customer_name` → `chat_name` → telefone formatado →
 * rótulo pelo tipo do chat → "Contato sem nome". Nunca usa o telefone da
 * CONEXÃO (que não identifica o contato) e nunca devolve string vazia — antes,
 * contatos sem `customer_name` produziam rótulos como "Conversa com " e
 * avatares/abas em branco no quadro, no dock e no cabeçalho do chat.
 */
export function conversationDisplayName(conversation: ConversationIdentity): string {
  const name = normalizeConversationContactName(conversation.customer_name);
  if (name) return name;
  const chatName = normalizeConversationContactName(conversation.chat_name);
  if (chatName) return chatName;
  const phone = conversation.customer_phone?.trim();
  if (phone) return prettyPhone(phone);
  return CHAT_TYPE_FALLBACK[conversation.chat_type ?? "direct"] ?? "Contato sem nome";
}
