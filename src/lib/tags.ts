import type { ConversationSummary, TagColor } from "@/lib/types";

/**
 * Paleta suave de etiquetas. A cor é persistida no banco (`conversation_tags.color`)
 * e sempre renderizada pela mesma classe — nunca aleatória por renderização.
 */
export const TAG_COLOR_CLASSES: Record<TagColor, string> = {
  slate: "bg-raised text-ink-muted ring-line",
  brand: "bg-accent-soft text-accent-strong ring-accent-ring/70",
  emerald: "bg-success-soft text-success ring-success/20",
  amber: "bg-warning-soft text-warning ring-warning/20",
  rose: "bg-danger-soft text-danger ring-danger/20",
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
