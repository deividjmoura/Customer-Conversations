"use client";

import type { ConversationSummary, ConversationTag, MessageType } from "@/lib/types";
import { Archive, ArchiveRestore, Pin, BellOff, Check } from "lucide-react";
import { DropdownMenu } from "@/components/ui/menu";
import { DeliveryStatus } from "./DeliveryStatus";
import { TooltipHint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { previewTextOf } from "@/lib/design";
import { formatCardTime, formatRelative } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { AudioIcon, FileIcon, ImageIcon, VideoIcon } from "@/components/ui/icons";
import { TagChips } from "./tag-chips";
import { conversationDisplayName } from "./display-name";

interface ConversationCardProps {
  conversation: ConversationSummary;
  tags: ConversationTag[];
  selected: boolean;
  onSelect: () => void;
  onOpenInfo: () => void;
  onArchive?: () => void;
  onMarkUnread?: () => void;
  pinned?: boolean;
  muted?: boolean;
  onTogglePin?: () => void;
  onToggleMute?: () => void;
  /** Modo de seleção múltipla (marcar como lidas em lote). */
  selectionMode?: boolean;
  onToggleSelect?: () => void;
  onPointerDown?: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerUp?: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave?: (event: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel?: (event: React.PointerEvent<HTMLElement>) => void;
}

function TypeGlyph({ type }: { type: MessageType | null }) {
  if (!type || type === "text") return null;
  const cls = "inline h-3.5 w-3.5 shrink-0 text-ink-3";
  if (type === "image") return <ImageIcon className={cls} />;
  if (type === "audio") return <AudioIcon className={cls} />;
  if (type === "video") return <VideoIcon className={cls} />;
  return <FileIcon className={cls} />;
}

/** Linha compacta inspirada na lista de conversas do WhatsApp Web. */
export function ConversationCard({
  conversation,
  tags,
  selected,
  onSelect,
  onOpenInfo,
  onArchive, onMarkUnread, pinned, muted, onTogglePin, onToggleMute,
  selectionMode, onToggleSelect, onPointerDown, onPointerUp, onPointerLeave, onPointerCancel,
}: ConversationCardProps) {
  const unread = conversation.unread_count > 0;
  const preview = previewTextOf(conversation);
  const chatType = conversation.chat_type ?? "direct";
  const displayName = conversationDisplayName(conversation);

  return (
    <article
      aria-label={"Conversa com " + displayName}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onPointerCancel={onPointerCancel}
      className={cn(
        "group flex min-h-[76px] w-full min-w-0 items-center gap-2.5 border-b border-line px-2.5 py-2",
        "transition-colors duration-150 ease-emphasized",
        selected ? "bg-[var(--wa-current-active,var(--primary-tint))]" : "bg-surface hover:bg-[var(--wa-current-hover,var(--surface-2))]",
        selectionMode && onToggleSelect ? "cursor-pointer" : "",
      )}
    >
      {selectionMode && onToggleSelect && (
        <button
          type="button"
          onClick={onToggleSelect}
          aria-pressed={selected}
          aria-label={selected ? "Desmarcar " + displayName : "Marcar " + displayName}
          className="shrink-0 rounded-full border-2 text-primary focus-visible:outline-offset-2"
          style={{ width: "20px", height: "20px" }}
        >
          {selected && <Check className="h-4 w-4" />}
        </button>
      )}
      <button
        type="button"
        onClick={onOpenInfo}
        aria-label={"Abrir informações de " + displayName}
        className="shrink-0 rounded-full transition-transform duration-150 hover:scale-[1.03] focus-visible:outline-offset-4"
      >
        <Avatar
          name={displayName}
          src={conversation.customer_avatar}
          size="lg"
        />
      </button>

      <button
        type="button"
        onClick={selectionMode && onToggleSelect ? onToggleSelect : onSelect}
        aria-current={selected ? "true" : undefined}
        aria-pressed={selectionMode && onToggleSelect ? selected : undefined}
        className="flex min-h-[58px] min-w-0 flex-1 items-center gap-2 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
          <span className={cn("flex min-w-0 gap-2", onMarkUnread ? "items-baseline justify-between" : "flex-col gap-0")}>
            <span className={cn("min-w-0 truncate leading-[20px] tracking-tight", onMarkUnread ? "text-[15px]" : "text-[13px]", unread ? "font-semibold text-ink" : "font-medium text-ink")}>
              {displayName}
              {pinned && <Pin className="ml-1 inline h-3 w-3 text-ink-3" aria-label="Fixada neste navegador" />}
              {muted && <BellOff className="ml-1 inline h-3 w-3 text-ink-3" aria-label="Silenciada neste navegador" />}
              {chatType !== "direct" && (
                <span className="ml-1.5 text-[10px] font-medium text-ink-3">
                  {chatType === "group" ? "Grupo" : "Transmissão"}
                </span>
              )}
            </span>
            <time
              dateTime={conversation.last_message_at ?? undefined}
              className={cn(
                "shrink-0 leading-4 tabular-nums", onMarkUnread ? "text-[11px]" : "text-[10px]",
                unread ? "font-medium text-primary" : "text-ink-3",
              )}
            >
              {onMarkUnread ? formatCardTime(conversation.last_message_at) : formatRelative(conversation.last_message_at)}
            </time>
          </span>

          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1 truncate text-[12px] leading-[17px]", unread ? "font-medium text-ink" : "text-ink-2")}>
              {conversation.last_message_type && conversation.last_message_type !== "text" && (
                <TypeGlyph type={conversation.last_message_type} />
              )}
              {conversation.last_message_direction === "outbound" && conversation.last_message_status && <DeliveryStatus status={conversation.last_message_status} />}
              <span className="truncate">{preview}</span>
            </span>
            {unread && (
              <span
                className="count-badge h-[18px] min-w-[18px] shrink-0 px-1 text-[10px]"
                aria-label={conversation.unread_count + " não lidas"}
              >
                {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
              </span>
            )}
          </span>

          {(conversation.tag_ids?.length ?? 0) > 0 && (
            <TagChips
              tags={tags}
              tagIds={conversation.tag_ids}
              max={2}
              className="mt-0.5 min-w-0 flex-nowrap overflow-hidden"
            />
          )}
        </span>
      </button>
      {onMarkUnread && !selectionMode && <DropdownMenu side="auto" label={`Mais opções de ${displayName}`}
        className="shrink-0 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
        items={[
          ...(onTogglePin ? [{ label: pinned ? "Desafixar" : "Fixar", description: "Neste navegador", onSelect: onTogglePin }] : []),
          ...(onArchive ? [{ label: conversation.archived_at ? "Restaurar conversa" : "Arquivar conversa", onSelect: onArchive }] : []),
          ...(onToggleMute ? [{ label: muted ? "Ativar notificações" : "Silenciar", description: "Neste navegador", onSelect: onToggleMute }] : []),
          { label: "Marcar como não lida", onSelect: onMarkUnread },
        ]} />}
      {onArchive && !onMarkUnread && !selectionMode && <TooltipHint label={conversation.archived_at ? "Restaurar conversa" : "Arquivar conversa"}>
        <button type="button" onClick={onArchive}
          aria-label={conversation.archived_at ? "Restaurar conversa" : "Arquivar conversa"}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:outline-offset-2">
          {conversation.archived_at ? <ArchiveRestore size={15} /> : <Archive size={15} />}
        </button>
      </TooltipHint>}
    </article>
  );
}
