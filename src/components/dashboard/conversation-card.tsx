"use client";

import type { ConversationSummary, ConversationTag, MessageType } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { phoneTail, prettyPhone, previewTextOf } from "@/lib/design";
import { formatRelative } from "@/lib/format";
import { CustomerAvatar } from "./customer-avatar";
import { AudioIcon, FileIcon, ImageIcon, VideoIcon } from "@/components/ui/icons";
import { TagChips } from "./tag-chips";

interface ConversationCardProps {
  conversation: ConversationSummary;
  tags: ConversationTag[];
  selected: boolean;
  onSelect: () => void;
}

function TypeGlyph({ type }: { type: MessageType | null }) {
  if (!type || type === "text") return null;
  const cls = "inline h-3.5 w-3.5 shrink-0 text-ink-3";
  if (type === "image") return <ImageIcon className={cls} />;
  if (type === "audio") return <AudioIcon className={cls} />;
  if (type === "video") return <VideoIcon className={cls} />;
  return <FileIcon className={cls} />;
}

export function ConversationCard({
  conversation,
  tags,
  selected,
  onSelect,
}: ConversationCardProps) {
  const unread = conversation.unread_count > 0;
  const preview = previewTextOf(conversation);
  const fullDestination = `${ACCOUNT_TYPE_LABELS[conversation.connection_type]} · ${prettyPhone(
    conversation.connection_phone,
  )}`;
  const tail = phoneTail(conversation.connection_phone);

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group relative grid w-full min-w-0 grid-rows-[auto_2.5rem_1.5rem] gap-2 overflow-hidden rounded-md border px-3.5 py-3 text-left",
        "transition-[border-color,box-shadow,background-color] duration-150 ease-emphasized",
        selected
          ? "border-primary bg-primary-tint"
          : "border-line bg-surface hover:border-line-strong hover:shadow-e1",
      )}
    >
      {/* Linha 1: Avatar 36px + nome em destaque + horário relativo + contador não lidas */}
      <div className="flex min-w-0 items-center gap-2.5">
        <CustomerAvatar
          conversationId={conversation.id}
          name={conversation.customer_name}
          fallbackSrc={conversation.customer_avatar}
          size="sm"
          statusDot={conversation.connection_status === "connected" ? "online" : null}
        />

        <span className="min-w-0 flex-1 truncate text-body font-semibold tracking-tight text-ink">
          {conversation.customer_name}
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          <time
            dateTime={conversation.last_message_at ?? undefined}
            className={cn(
              "text-caption tabular-nums",
              unread ? "font-semibold text-primary" : "text-ink-3",
            )}
          >
            {formatRelative(conversation.last_message_at)}
          </time>
          {unread && (
            <span
              className="count-badge"
              aria-label={`${conversation.unread_count} não lidas`}
            >
              {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
            </span>
          )}
        </div>
      </div>

      {/* Linha 2 (altura fixa 2.5rem): prévia em até 2 linhas */}
      <p
        className={cn(
          "line-clamp-2 min-w-0 overflow-hidden break-words text-aux leading-5",
          unread ? "font-medium text-ink" : "text-ink-2",
        )}
      >
        {conversation.last_message_type && conversation.last_message_type !== "text" && (
          <span className="mr-1 inline-flex translate-y-[2px]">
            <TypeGlyph type={conversation.last_message_type} />
          </span>
        )}
        {preview}
      </p>

      {/* Linha 3 (altura fixa 1.5rem): etiquetas à esquerda + número abreviado à direita */}
      <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden">
        <TagChips
          tags={tags}
          tagIds={conversation.tag_ids}
          max={2}
          className="min-w-0 flex-1 flex-nowrap overflow-hidden"
        />
        <span
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium tabular-nums text-ink-3"
          title={fullDestination}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              conversation.connection_status === "connected"
                ? "bg-ok"
                : conversation.connection_status === "error"
                  ? "bg-danger"
                  : "bg-neutral",
            )}
            aria-hidden="true"
          />
          {`···${tail}`}
        </span>
      </div>
    </button>
  );
}
