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
  onOpenInfo: () => void;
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
}: ConversationCardProps) {
  const unread = conversation.unread_count > 0;
  const preview = previewTextOf(conversation);
  const fullDestination =
    ACCOUNT_TYPE_LABELS[conversation.connection_type] + " · " +
    prettyPhone(conversation.connection_phone);
  const tail = phoneTail(conversation.connection_phone);

  return (
    <article
      aria-label={"Conversa com " + conversation.customer_name}
      className={cn(
        "group flex min-h-[76px] w-full min-w-0 items-center gap-2.5 border-b border-line px-2.5 py-2",
        "transition-colors duration-150 ease-emphasized",
        selected ? "bg-primary-tint" : "bg-surface hover:bg-surface-2",
      )}
    >
      <button
        type="button"
        onClick={onOpenInfo}
        aria-label={"Abrir informações de " + conversation.customer_name}
        className="shrink-0 rounded-full transition-transform duration-150 hover:scale-[1.03] focus-visible:outline-offset-4"
      >
        <CustomerAvatar
          conversationId={conversation.id}
          name={conversation.customer_name}
          fallbackSrc={conversation.customer_avatar}
          size="md"
          statusDot={conversation.connection_status === "connected" ? "online" : null}
        />
      </button>

      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className="flex min-h-[58px] min-w-0 flex-1 items-center gap-2 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
          <span className="flex min-w-0 flex-col gap-0">
            <span className={cn("min-w-0 truncate text-[13px] leading-[18px] tracking-tight", unread ? "font-semibold text-ink" : "font-medium text-ink")}>
              {conversation.customer_name}
            </span>
            <time
              dateTime={conversation.last_message_at ?? undefined}
              className={cn(
                "text-[10px] leading-4 tabular-nums",
                unread ? "font-medium text-primary" : "text-ink-3",
              )}
            >
              {formatRelative(conversation.last_message_at)}
            </time>
          </span>

          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1 truncate text-[12px] leading-[17px]", unread ? "font-medium text-ink" : "text-ink-2")}>
              {conversation.last_message_type && conversation.last_message_type !== "text" && (
                <TypeGlyph type={conversation.last_message_type} />
              )}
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

          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[10px] leading-4 tabular-nums text-ink-3">
              {prettyPhone(conversation.customer_phone)}
            </span>
            <span
              className="inline-flex shrink-0 items-center gap-1 text-[10px] leading-4 font-medium tabular-nums text-ink-3"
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
              {"···" + tail}
            </span>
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
    </article>
  );
}
