"use client";

import type { ConversationTag } from "@/lib/types";
import { tagColorClass } from "@/lib/tags";
import { cn } from "@/lib/utils";

export function TagChip({
  tag,
  onRemove,
  className,
}: {
  tag: ConversationTag;
  onRemove?: () => void;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1",
        tagColorClass(tag.color),
        className,
      )}
    >
      {tag.name}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remover etiqueta ${tag.name}`}
          className="rounded-full px-0.5 text-current/70 hover:bg-black/5"
        >
          ×
        </button>
      )}
    </span>
  );
}

export function TagChips({
  tags,
  tagIds,
  max,
  className,
}: {
  tags: ConversationTag[];
  tagIds: string[] | undefined;
  max?: number;
  className?: string;
}) {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const selected = (tagIds ?? []).map((id) => byId.get(id)).filter((tag): tag is ConversationTag => Boolean(tag));
  if (selected.length === 0) return null;
  const visible = typeof max === "number" ? selected.slice(0, max) : selected;
  const hidden = selected.length - visible.length;

  return (
    <span className={cn("flex flex-wrap items-center gap-1", className)}>
      {visible.map((tag) => (
        <TagChip key={tag.id} tag={tag} />
      ))}
      {hidden > 0 && (
        <span className="text-[11px] text-slate-400">+{hidden}</span>
      )}
    </span>
  );
}
