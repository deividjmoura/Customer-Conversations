import type { ConversationSummary, TagColor } from "@/lib/types";

export const TAG_COLOR_CLASSES: Record<TagColor, string> = {
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
};

export function tagColorClass(color: string | null | undefined): string {
  return TAG_COLOR_CLASSES[(color ?? "slate") as TagColor] ?? TAG_COLOR_CLASSES.slate;
}

export function validateTagName(name: string): { ok: boolean; error?: string } {
  const clean = String(name ?? "").trim();
  if (!clean) return { ok: false, error: "Informe o nome da etiqueta." };
  if (clean.length > 40) return { ok: false, error: "O nome deve ter no máximo 40 caracteres." };
  return { ok: true };
}

/** Filtra conversas por etiqueta selecionada (`null` = todas). */
export function filterConversationsByTag(
  conversations: ConversationSummary[],
  tagId: string | null,
): ConversationSummary[] {
  if (!tagId) return conversations;
  return conversations.filter((conversation) => (conversation.tag_ids ?? []).includes(tagId));
}

/** Aplica/remove uma etiqueta no estado local sem esperar o servidor. */
export function toggleConversationTag(
  conversations: ConversationSummary[],
  conversationId: string,
  tagId: string,
  attached: boolean,
): ConversationSummary[] {
  return conversations.map((conversation) => {
    if (conversation.id !== conversationId) return conversation;
    const current = conversation.tag_ids ?? [];
    const next = attached
      ? current.includes(tagId)
        ? current
        : [...current, tagId]
      : current.filter((id) => id !== tagId);
    return { ...conversation, tag_ids: next };
  });
}

/** Contagem de conversas por etiqueta (para os filtros da lista). */
export function countConversationsByTag(
  conversations: ConversationSummary[],
  tagIds: string[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tagId of tagIds) counts[tagId] = 0;
  for (const conversation of conversations) {
    for (const tagId of conversation.tag_ids ?? []) {
      if (tagId in counts) counts[tagId] += 1;
    }
  }
  return counts;
}
