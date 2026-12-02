"use client";

import type { ConversationTag } from "@/lib/types";
import { tagColorClass } from "@/lib/tags";
import { cn } from "@/lib/utils";
import { XIcon } from "@/components/ui/icons";

export function TagChip({
  tag,
  onRemove,
  onClick,
  className,
  size = "sm",
  disabled,
}: {
  tag: ConversationTag;
  onRemove?: () => void;
  onClick?: () => void;
  className?: string;
  size?: "sm" | "md";
  disabled?: boolean;
}) {
  const content = (
    <>
      <span className="max-w-[9rem] truncate">{tag.name}</span>
      {onRemove && (
        <span
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.stopPropagation();
            event.preventDefault();
            onRemove();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              onRemove();
            }
          }}
          aria-label={`Remover etiqueta ${tag.name}`}
          title={`Remover ${tag.name}`}
          className="-mr-1 flex h-4 w-4 items-center justify-center rounded-full text-current/60 transition-colors hover:bg-black/10 hover:text-current"
        >
          <XIcon className="h-3 w-3" />
        </span>
      )}
    </>
  );

  const classes = cn(
    "inline-flex items-center gap-1 rounded-full font-medium ring-1 ring-inset",
    size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
    tagColorClass(tag.color),
    onClick && "transition-transform duration-150 hover:-translate-y-px",
    disabled && "pointer-events-none opacity-60",
    className,
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={classes} title={`Filtrar por ${tag.name}`}>
        {content}
      </button>
    );
  }

  return <span className={classes}>{content}</span>;
}

export function TagChips({
  tags,
  tagIds,
  max,
  className,
  size = "sm",
}: {
  tags: ConversationTag[];
  tagIds: string[] | undefined;
  max?: number;
  className?: string;
  size?: "sm" | "md";
}) {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const selected = (tagIds ?? [])
    .map((id) => byId.get(id))
    .filter((tag): tag is ConversationTag => Boolean(tag));
  if (selected.length === 0) return null;
  const visible = typeof max === "number" ? selected.slice(0, max) : selected;
  const hidden = selected.length - visible.length;

  return (
    <span className={cn("flex flex-wrap items-center gap-1", className)}>
      {visible.map((tag) => (
        <TagChip key={tag.id} tag={tag} size={size} />
      ))}
      {hidden > 0 && (
        <span
          className="text-[11px] font-medium text-ink-subtle"
          title={selected
            .slice(visible.length)
            .map((tag) => tag.name)
            .join(", ")}
        >
          +{hidden}
        </span>
      )}
    </span>
  );
}
