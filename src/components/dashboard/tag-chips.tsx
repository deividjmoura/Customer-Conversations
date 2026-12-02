"use client";

import type { ConversationTag, TagColor } from "@/lib/types";
import { cn } from "@/lib/utils";
import { CheckIcon, XIcon } from "@/components/ui/icons";

/**
 * Mapeamento de etiquetas para a paleta Lagom Fjord (fundo tint, texto na cor
 * cheia e borda 1px com 25% de opacidade). "Sucesso" (emerald) inclui ícone de
 * check para distinguir de "Verde" (brand) sem depender exclusivamente de cor.
 */
export const LAGOM_TAG_STYLES: Record<TagColor, string> = {
  slate: "bg-neutral-tint text-neutral border-neutral-border",
  brand: "bg-primary-tint text-primary border-primary-border",
  emerald: "bg-ok-tint text-ok border-ok-border",
  amber: "bg-warn-tint text-warn border-warn-border",
  rose: "bg-danger-tint text-danger border-danger-border",
  violet: "bg-violet-tint text-violet border-violet-border",
};

export const LAGOM_TAG_DOT: Record<TagColor, string> = {
  slate: "bg-neutral",
  brand: "bg-primary",
  emerald: "bg-ok",
  amber: "bg-warn",
  rose: "bg-danger",
  violet: "bg-violet",
};

export function TagChip({
  tag,
  onRemove,
  onClick,
  className,
  size = "sm",
  disabled,
}: {
  tag: Pick<ConversationTag, "name" | "color"> & { id?: string };
  onRemove?: () => void;
  onClick?: () => void;
  className?: string;
  size?: "sm" | "md";
  disabled?: boolean;
}) {
  const colorStyle = LAGOM_TAG_STYLES[tag.color] ?? LAGOM_TAG_STYLES.slate;
  const isSuccess = tag.color === "emerald";

  const content = (
    <>
      {isSuccess && <CheckIcon className="h-3 w-3 shrink-0" />}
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
          className="-mr-1 flex h-4 w-4 items-center justify-center rounded-full opacity-70 transition-opacity hover:opacity-100"
        >
          <XIcon className="h-3 w-3" />
        </span>
      )}
    </>
  );

  const classes = cn(
    "inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-caption font-medium",
    size === "md" && "h-7 px-3",
    colorStyle,
    disabled && "pointer-events-none opacity-55",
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
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {visible.map((tag) => (
        <TagChip key={tag.id} tag={tag} size={size} />
      ))}
      {hidden > 0 && (
        <span
          className="inline-flex h-6 items-center rounded-full border border-line bg-surface-2 px-2 text-caption font-medium tabular-nums text-ink-2"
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
