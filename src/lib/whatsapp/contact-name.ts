const GENERIC_CONTACT_NAMES = new Set([
  "conversa whatsapp",
  "contato sem nome",
  "grupo do whatsapp",
  "grupo sem nome",
  "lista de transmissão",
  "transmissão sem nome",
]);

/** Returns only a meaningful display name; phone-like values use the formatted phone fallback. */
export function normalizeConversationContactName(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/\s+/g, " ").trim();
  if (!name || GENERIC_CONTACT_NAMES.has(name.toLocaleLowerCase("pt-BR"))) return null;
  if (/^[+\d\s().:-]+$/.test(name)) return null;
  return name;
}

/** Direct chats use the saved customer name; groups and broadcasts use their chat title. */
export function resolveConversationContactName(
  chatType: "direct" | "group" | "broadcast" | undefined,
  chatName: string | null | undefined,
  customerName: string | null | undefined,
): string {
  const chat = normalizeConversationContactName(chatName);
  const customer = normalizeConversationContactName(customerName);
  const isGroupChat = chatType === "group" || chatType === "broadcast";
  return (isGroupChat ? chat ?? customer : customer ?? chat) ?? "";
}
