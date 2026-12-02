"use client";

import type { ConversationSummary, ConversationTag } from "@/lib/types";
import { CONNECTION_STATUS_LABELS, MESSAGE_TYPE_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatCardTime } from "@/lib/format";
import { phoneTail, previewTextOf } from "@/lib/design";
import { connectionTone } from "@/lib/status";
import { TONE_DOT } from "@/lib/status";
import { Avatar } from "@/components/ui/avatar";
import {
  AudioIcon,
  FileIcon,
  ImageIcon,
  VideoIcon,
} from "@/components/ui/icons";
import { TagChips } from "./tag-chips";

interface ConversationCardProps {
  conversation: ConversationSummary;
  tags: ConversationTag[];
  selected: boolean;
  onSelect: (id: string) => void;
}

function PreviewIcon({ type }: { type: ConversationSummary["last_message_type"] }) {
  const className = "h-3.5 w-3.5 shrink-0 text-ink-faint";
  switch (type) {
    case "image":
      return <ImageIcon className={className} />;
    case "audio":
      return <AudioIcon className={className} />;
    case "video":
      return <VideoIcon className={className} />;
    case "document":
      return <FileIcon className={className} />;
    default:
      return null;
  }
}

/**
 * Cartão compacto do quadro: nome e última mensagem conduzem a leitura;
 * o resto (etiquetas, número responsável, não lidas) fica em segundo plano.
 */
export function ConversationCard({ conversation, tags, selected, onSelect }: ConversationCardProps) {
  const unread = conversation.unread_count > 0;
  const isMedia = Boolean(conversation.last_message_type && conversation.last_message_type !== "text");
  const mediaLabel = conversation.last_message_type
    ? MESSAGE_TYPE_LABELS[conversation.last_message_type]
    : null;

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.id)}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group relative w-full rounded-card border px-3 py-2.5 text-left",
        "transition-[border-color,background-color,box-shadow] duration-150 ease-emphasized",
        selected
          ? "border-accent/35 bg-accent-soft/45 shadow-card"
          : "border-line/70 bg-surface hover:border-line-strong hover:bg-raised/70",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
      )}
    >
      {selected && (
        <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent" aria-hidden />
      )}

      <div className="flex gap-2.5">
        <Avatar
          name={conversation.customer_name}
          src={conversation.customer_avatar}
          size="sm"
          statusDot={conversation.connection_status === "connected" ? "online" : "offline"}
          className="mt-0.5"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[13px] leading-5",
                unread ? "font-semibold text-ink" : "font-medium text-ink",
              )}
            >
              {conversation.customer_name}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-ink-subtle">
              {formatCardTime(conversation.last_message_at)}
            </span>
          </div>

          <p
            className={cn(
              "mt-0.5 flex items-start gap-1 text-[12.5px] leading-[1.45]",
              unread ? "text-ink-muted" : "text-ink-subtle",
            )}
          >
            {isMedia && <PreviewIcon type={conversation.last_message_type} />}
            <span className="line-clamp-2 min-w-0">
              {isMedia && mediaLabel ? `${mediaLabel} · ` : ""}
              {previewTextOf(conversation)}
            </span>
          </p>

          <div className="mt-1.5 flex items-center gap-1.5">
            <span
              className="inline-flex min-w-0 items-center gap-1 rounded-md bg-raised px-1.5 py-0.5 text-[10.5px] font-medium text-ink-subtle ring-1 ring-inset ring-line/70"
              title={`Número responsável ${conversation.connection_phone} · ${
                CONNECTION_STATUS_LABELS[conversation.connection_status]
              }`}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  TONE_DOT[connectionTone(conversation.connection_status)],
                )}
              />
              {phoneTail(conversation.connection_phone)}
            </span>

            <TagChips tags={tags} tagIds={conversation.tag_ids} max={1} className="min-w-0" />

            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {conversation.connection_status === "error" && (
                <span
                  className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold text-danger"
                  title="A conexão deste número precisa de atenção"
                >
                  Erro
                </span>
              )}
              {unread && (
                <span
                  className="count-badge h-[18px] min-w-[18px] px-1 text-[10.5px]"
                  aria-label={`${conversation.unread_count} mensagens não lidas`}
                >
                  {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
                </span>
              )}
            </span>
          </div>
        </div>
      </div>
    </button>
  );
}
