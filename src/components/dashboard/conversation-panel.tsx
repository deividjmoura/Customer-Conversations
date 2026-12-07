"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ConversationSummary, ConversationTag, Message, QuickReply } from "@/lib/types";
import {
  MESSAGE_TYPE_LABELS,
} from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";
import { formatDaySeparator, formatMessageTime } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState, Skeleton, Spinner } from "@/components/ui/feedback";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  AudioIcon,
  ChevronRightIcon,
  DownloadIcon,
  FileIcon,
  ForwardIcon,
  ImageIcon,
  ReplyIcon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  TrashIcon,
  VideoIcon,
  WifiOffIcon,
  XIcon,
} from "@/components/ui/icons";
import { DeliveryStatus } from "./DeliveryStatus";
import { MessageContent } from "./MessageContent";
import { Search, X } from "lucide-react";
import { prettyPhone } from "@/lib/design";
import { MessageComposer } from "./message-composer";
import { isMessageForwardable } from "./forward-message-dialog";
import { ConversationComposerFocus } from "./conversation-composer-focus";
import { ExpandableMedia } from "./expandable-media";
import { conversationDisplayName } from "./display-name";

interface ConversationPanelProps {
  conversation: ConversationSummary;
  messages: Message[];
  tags: ConversationTag[];
  quickReplies: QuickReply[];
  loading: boolean;
  loadingOlder: boolean;
  hasMore: boolean;
  error: string | null;
  mode: "supabase" | "demo";
  infoOpen: boolean;
  splitActive?: boolean;
  active?: boolean;
  canSplit?: boolean;
  splitMode?: boolean;
  onToggleSplit?: () => void;
  onBack: () => void;
  onLogout?: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleInfo: () => void;
  onLoadOlder: () => void;
  onRetry: () => void;
  /** Envio real pelo telefone da conversa (integrado à produção). */
  onSendMessage?: (text: string) => Promise<void>;
  onSendMedia?: (
    file: File,
    caption: string,
    ptt: boolean,
    requestId: string,
    onProgress: (progress: number) => void,
  ) => Promise<string | null>;
  onForwardMessage?: (message: Message) => void;
  /** Inicia uma resposta à mensagem citada (quote visual no compositor). */
  onReplyMessage?: (message: Message) => void;
  /** Mensagem citada na resposta (quote visual no compositor). */
  repliedTo?: { id: string; senderName: string | null; snippet: string } | null;
  /** Cancela a resposta em curso. */
  onCancelReply?: () => void;
  /** Abre o diálogo de exclusão local da mensagem. */
  onDeleteMessage?: (message: Message) => void;
}

const URL_SPLIT = /(https?:\/\/[^\s<]+)/g;
const GROUP_WINDOW_MS = 5 * 60 * 1000;

export function getVisualViewportKeyboardInset(
  layoutHeight: number,
  viewportHeight: number,
  viewportOffsetTop: number,
): number {
  return Math.max(0, layoutHeight - viewportHeight - viewportOffsetTop);
}

export function getKeyboardAwareScrollPadding(keyboardInset: number): string | undefined {
  return keyboardInset > 0 ? `calc(9rem + ${keyboardInset}px)` : undefined;
}

function formatPtBytes(bytes: number | null | undefined): string {
  const raw = formatBytes(bytes);
  return raw ? raw.replace(".", ",") : "";
}

function truncateMiddle(text: string, maxLength = 30): string {
  if (text.length <= maxLength) return text;
  const keepStart = Math.ceil((maxLength - 1) * 0.58);
  const keepEnd = Math.max(4, maxLength - 1 - keepStart);
  return `${text.slice(0, keepStart)}…${text.slice(-keepEnd)}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function capitalizeFirst(text: string): string {
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function MessageText({
  content,
  meta,
}: {
  content: string;
  meta: React.ReactNode;
}) {
  const parts = content.split(URL_SPLIT);
  return (
    <p className="whitespace-pre-wrap break-words text-bubble leading-[22px]">
      {parts.map((part, index) =>
        part.startsWith("http") ? (
          <a
            key={`${part}-${index}`}
            href={part}
            target="_blank"
            rel="noreferrer noopener"
            className="underline decoration-current/45 underline-offset-2 transition-opacity hover:opacity-80"
          >
            {part}
          </a>
        ) : (
          <span key={`text-${index}`}><MessageContent text={part} /></span>
        ),
      )}
      <span className="float-right ml-3 mt-1.5 inline-flex select-none items-center gap-1 align-bottom">
        {meta}
      </span>
    </p>
  );
}

export function normalizeAudioDuration(raw: number): number {
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function AudioBubblePlayer({
  mediaUrl,
  mediaState,
  sizeLabel,
  filename,
  outbound,
  onMediaError,
}: {
  mediaUrl: string | null;
  mediaState: "loading" | "pending" | "ready" | "failed" | "unavailable";
  sizeLabel: string;
  filename: string | null;
  outbound: boolean;
  onMediaError?: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !mediaUrl) return;
    if (playing) {
      audio.pause();
    } else {
      void audio.play().catch(() => setPlaying(false));
    }
  };

  const handleSeek = (event: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(duration) || duration <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const nextTime = ratio * duration;
    if (!Number.isFinite(nextTime)) return;
    audio.currentTime = nextTime;
    setCurrentTime(audio.currentTime);
  };

  const safeDuration = normalizeAudioDuration(duration);
  const progress =
    safeDuration > 0 ? Math.min(100, (currentTime / safeDuration) * 100) : 0;
  const unavailable = mediaState === "failed" || mediaState === "unavailable";
  const pending = mediaState === "loading" || mediaState === "pending";

  return (
    <div className="min-w-[230px] max-w-[300px] py-0.5">
      {mediaUrl && (
        <audio
          ref={audioRef}
          preload="metadata"
          src={mediaUrl}
          onLoadedMetadata={(e) => setDuration(normalizeAudioDuration(e.currentTarget.duration))}
          onDurationChange={(e) => setDuration(normalizeAudioDuration(e.currentTarget.duration))}
          onTimeUpdate={(e) => {
            const nextCurrent = e.currentTarget.currentTime;
            setCurrentTime(Number.isFinite(nextCurrent) && nextCurrent >= 0 ? nextCurrent : 0);
            const nextDuration = normalizeAudioDuration(e.currentTarget.duration);
            if (nextDuration > 0) setDuration(nextDuration);
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => {
            setPlaying(false);
            onMediaError?.();
          }}
          onEnded={() => {
            setPlaying(false);
            setCurrentTime(0);
          }}
          className="hidden"
        />
      )}

      {unavailable ? (
        <div className="flex h-9 items-center gap-3">
          <span
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
              outbound
                ? "bg-bubble-out-surface text-bubble-out-meta"
                : "bg-surface-2 text-ink-3",
            )}
          >
            <WifiOffIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "text-aux font-medium",
                outbound ? "text-bubble-out-ink" : "text-ink-2",
              )}
            >
              Áudio indisponível
            </p>
            <div
              className={cn(
                "mt-1.5 border-b border-dashed",
                outbound ? "border-bubble-out-line" : "border-line-strong",
              )}
            />
          </div>
        </div>
      ) : (
        <div className="flex h-9 items-center gap-3">
          <button
            type="button"
            disabled={!mediaUrl}
            onClick={togglePlay}
            aria-label={playing ? "Pausar áudio" : "Reproduzir áudio"}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity",
              outbound
                ? "bg-bubble-out-surface text-bubble-out-ink hover:opacity-90"
                : "bg-primary-tint text-primary hover:opacity-90",
              !mediaUrl && "cursor-not-allowed opacity-60",
            )}
          >
            {pending ? (
              <Spinner className="h-4 w-4" />
            ) : playing ? (
              <PauseIcon className="h-4 w-4" />
            ) : (
              <PlayIcon className="h-4 w-4" />
            )}
          </button>

          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={Math.round(safeDuration || 100)}
            aria-valuenow={Math.round(currentTime)}
            aria-label="Progresso do áudio"
            title="Indicador ilustrativo; duração e progresso reais do áudio"
            onClick={handleSeek}
            className={cn(
              "relative flex h-7 flex-1 cursor-pointer items-center gap-[2px] overflow-hidden rounded-full",
              outbound ? "bg-bubble-out-line" : "bg-line",
            )}
          >
            {Array.from({ length: 32 }, (_, index) => <span key={index} aria-hidden="true"
              className={cn("w-[3px] shrink-0 rounded-full", index / 32 * 100 <= progress ? "bg-primary" : "bg-ink-3/40")}
              style={{ height: `${20 + ((index * 17 + 11) % 65)}%` }} />)}
            <span
              className={cn(
                "sr-only",
                outbound ? "bg-bubble-out-ink" : "bg-primary",
              )}
              style={{ width: `${progress}%` }}
            />
          </div>

          <span
            className={cn(
              "shrink-0 text-caption tabular-nums",
              outbound ? "text-bubble-out-meta" : "text-ink-3",
            )}
          >
            {playing || currentTime > 0 ? formatDuration(currentTime) : formatDuration(safeDuration)}
          </span>
        </div>
      )}

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <span
          className={cn(
            "text-caption tabular-nums",
            outbound ? "text-bubble-out-meta" : "text-ink-3",
          )}
        >
          Áudio{sizeLabel ? ` · ${sizeLabel}` : ""}
          {pending ? " · preparando" : ""}
        </span>
        {mediaUrl && (
          <a
            href={mediaUrl}
            target="_blank"
            rel="noreferrer noopener"
            download={filename ?? undefined}
            aria-label="Baixar áudio"
            title="Baixar áudio"
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors",
              outbound
                ? "text-bubble-out-meta hover:bg-bubble-out-surface hover:text-bubble-out-ink"
                : "text-ink-3 hover:bg-surface-2 hover:text-ink",
            )}
          >
            <DownloadIcon className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}

export function AttachmentCard({ message, outbound }: { message: Message; outbound: boolean }) {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaState, setMediaState] = useState<
    "loading" | "pending" | "ready" | "failed" | "unavailable"
  >("loading");
  const [refreshAttempt, setRefreshAttempt] = useState(0);

  const handleMediaError = useCallback(() => {
    setMediaUrl(null);
    setRefreshAttempt((current) => {
      if (current >= 1) {
        setMediaState("failed");
        return current;
      }
      setMediaState("loading");
      return current + 1;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    if (
      !["image", "audio", "video", "document"].includes(message.message_type) ||
      !message.media_download_status
    ) {
      setMediaState("unavailable");
      return;
    }

    const loadMedia = async () => {
      try {
        const response = await fetch(
          `/api/conversations/${message.conversation_id}/messages/${message.id}/media`,
          { cache: "no-store" },
        );
        if (cancelled) return;

        if (response.status === 202 && attempts < 20) {
          attempts += 1;
          setMediaState("pending");
          timer = setTimeout(() => void loadMedia(), 1500);
          return;
        }
        if (!response.ok) {
          setMediaState("failed");
          return;
        }

        const result = (await response.json()) as { url?: string };
        if (cancelled || typeof result.url !== "string" || !result.url) return;
        setMediaUrl(result.url);
        setMediaState("ready");
      } catch {
        if (!cancelled) setMediaState("failed");
      }
    };

    if (message.media_download_status === "pending" || message.media_download_status === "ready") {
      void loadMedia();
    } else {
      setMediaState("failed");
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [
    message.conversation_id,
    message.id,
    message.message_type,
    message.media_download_status,
    refreshAttempt,
  ]);

  const sizeLabel = formatPtBytes(message.media_size_bytes);

  if (message.message_type === "audio") {
    return (
      <AudioBubblePlayer
        mediaUrl={mediaUrl}
        mediaState={mediaState}
        sizeLabel={sizeLabel}
        filename={message.media_filename}
        outbound={outbound}
        onMediaError={handleMediaError}
      />
    );
  }

  if (message.message_type === "image") {
    return (
      <div className="max-w-[320px]">
        {mediaUrl ? (
          <ExpandableMedia
            src={mediaUrl}
            kind="image"
            alt={message.content || message.media_filename || "Imagem recebida"}
            filename={message.media_filename}
            outbound={outbound}
            onError={handleMediaError}
          />
        ) : (
          <div
            className={cn(
              "flex aspect-[4/3] max-h-80 w-[260px] max-w-full flex-col items-center justify-center gap-1.5 rounded-md border",
              outbound
                ? "border-bubble-out-line bg-bubble-out-surface text-bubble-out-meta"
                : "border-line bg-surface-2 text-ink-3",
            )}
          >
            {mediaState === "loading" || mediaState === "pending" ? (
              <Spinner className="h-5 w-5" />
            ) : (
              <ImageIcon className="h-6 w-6" />
            )}
            <span className="text-caption tabular-nums">
              {sizeLabel || "Imagem"}
              {mediaState === "failed" || mediaState === "unavailable" ? " · indisponível" : ""}
            </span>
          </div>
        )}
      </div>
    );
  }

  if (message.message_type === "video") {
    return (
      <div className="max-w-[320px]">
        {mediaUrl ? (
          <ExpandableMedia
            src={mediaUrl}
            kind="video"
            alt={message.content || message.media_filename || "Vídeo recebido"}
            filename={message.media_filename}
            isGif={message.media_is_gif === true}
            outbound={outbound}
            onError={handleMediaError}
          />
        ) : (
          <div
            className={cn(
              "flex aspect-video max-h-80 w-[260px] max-w-full flex-col items-center justify-center gap-1.5 rounded-md bg-[var(--media-well)] text-[var(--media-well-fg)]",
            )}
          >
            {mediaState === "loading" || mediaState === "pending" ? (
              <Spinner className="h-5 w-5" />
            ) : (
              <VideoIcon className="h-6 w-6" />
            )}
            <span className="text-caption tabular-nums">
              {sizeLabel || "Vídeo"}
              {mediaState === "failed" || mediaState === "unavailable" ? " · indisponível" : ""}
            </span>
          </div>
        )}
      </div>
    );
  }

  // Documento (chip raio md, tile de ícone 40px raio sm, nome truncado no meio)
  const displayName = truncateMiddle(
    message.media_filename ?? MESSAGE_TYPE_LABELS[message.message_type],
    30,
  );
  const statusSuffix =
    mediaState === "pending" || mediaState === "loading"
      ? "preparando"
      : mediaState === "failed" || mediaState === "unavailable"
        ? "indisponível"
        : null;

  return (
    <div
      className={cn(
        "flex min-w-[220px] max-w-[320px] items-center gap-3 rounded-md border p-2.5",
        outbound
          ? "border-bubble-out-line bg-bubble-out-surface"
          : "border-line bg-surface-2",
      )}
    >
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-control",
          outbound ? "bg-bubble-out-surface text-bubble-out-ink" : "bg-surface text-primary border border-line",
        )}
      >
        <FileIcon className="h-5 w-5" />
      </span>

      <div className="min-w-0 flex-1">
        <p
          className="truncate text-body font-medium"
          title={message.media_filename ?? undefined}
        >
          {displayName}
        </p>
        <p
          className={cn(
            "text-caption tabular-nums",
            outbound ? "text-bubble-out-meta" : "text-ink-3",
          )}
        >
          {sizeLabel || "Documento"}
          {statusSuffix ? ` · ${statusSuffix}` : ""}
        </p>
      </div>

      {mediaUrl ? (
        <a
          href={mediaUrl}
          target="_blank"
          rel="noreferrer noopener"
          download={message.media_filename ?? undefined}
          aria-label="Baixar documento"
          title="Baixar documento"
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-control transition-colors",
            outbound
              ? "text-bubble-out-ink hover:bg-bubble-out-surface"
              : "text-ink-2 hover:bg-surface hover:text-ink",
          )}
        >
          <DownloadIcon className="h-4 w-4" />
        </a>
      ) : (
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center",
            outbound ? "text-bubble-out-meta" : "text-ink-3",
          )}
        >
          {mediaState === "pending" || mediaState === "loading" ? (
            <Spinner className="h-4 w-4" />
          ) : (
            <DownloadIcon className="h-4 w-4 opacity-50" />
          )}
        </span>
      )}
    </div>
  );
}

function QuoteReference({
  message,
  sourceMessage,
  outbound,
}: {
  message: Message;
  sourceMessage: Message | null;
  outbound: boolean;
}) {
  const sourceAuthor = sourceMessage
    ? sourceMessage.direction === "outbound"
      ? "Você"
      : sourceMessage.sender_name ?? "Participante"
    : "Mensagem original";
  const sourceText = sourceMessage
    ? sourceMessage.content?.trim() || MESSAGE_TYPE_LABELS[sourceMessage.message_type]
    : "Mensagem original não carregada";

  return (
    <div
      className={cn(
        "mb-1 max-w-full rounded-md border-l-2 px-2 py-1",
        outbound
          ? "border-bubble-out-meta bg-black/5 text-bubble-out-ink"
          : "border-primary/60 bg-surface-2 text-ink",
      )}
      aria-label={`Resposta a ${sourceAuthor}`}
    >
      <p
        className={cn(
          "inline-flex items-center gap-1 text-[11px] font-semibold leading-none",
          outbound ? "text-bubble-out-meta" : "text-ink-2",
        )}
      >
        <ReplyIcon className="h-3 w-3 shrink-0" />
        <span>{sourceAuthor}</span>
      </p>
      <p className="mt-0.5 line-clamp-2 break-words text-[11px] leading-4 opacity-85">
        {sourceText}
      </p>
    </div>
  );
}

function MessageBubble({
  message,
  sourceMessage,
  isFirstInGroup,
  showSender,
  onForwardMessage,
  onReplyMessage,
  onDeleteMessage,
}: {
  message: Message;
  sourceMessage: Message | null;
  isFirstInGroup: boolean;
  showSender: boolean;
  onForwardMessage?: (message: Message) => void;
  onReplyMessage?: (message: Message) => void;
  onDeleteMessage?: (message: Message) => void;
}) {
  const outbound = message.direction === "outbound";
  const showStatus = outbound && message.status;
  const forwardable = onForwardMessage ? isMessageForwardable(message) : null;
  const replyable = onReplyMessage !== undefined;
  const deletable = onDeleteMessage !== undefined;
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    const target = event.target as HTMLElement;
    if (!touch || target.closest("button, a, input, textarea, video, audio")) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressTriggeredRef.current = false;

    // Mobile: press and hold opens the forward picker; swipe right replies.
    if (onForwardMessage && forwardable?.allowed && window.innerWidth < 768) {
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTriggeredRef.current = true;
        onForwardMessage(message);
      }, 500);
    }
  };

  const handleTouchMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    const touch = event.touches[0];
    if (!start || !touch) return;
    if (Math.abs(touch.clientX - start.x) > 12 || Math.abs(touch.clientY - start.y) > 12) {
      clearLongPress();
    }
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    clearLongPress();
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    const touch = event.changedTouches[0];
    if (!touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (replyable && deltaX >= 64 && deltaX > Math.abs(deltaY) * 1.25) {
      onReplyMessage?.(message);
    }
  };

  const handleTouchCancel = () => {
    clearLongPress();
    touchStartRef.current = null;
    longPressTriggeredRef.current = false;
  };

  const meta = (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[11px] leading-none tabular-nums",
        outbound ? "text-bubble-out-meta" : "text-ink-3",
      )}
    >
      <span>{formatMessageTime(message.sent_at)}</span>
      {showStatus && message.status && <DeliveryStatus status={message.status} />}
    </span>
  );

  const forwardAction =
    onForwardMessage && forwardable ? (
      <button
        type="button"
        onClick={() => {
          if (forwardable.allowed) onForwardMessage(message);
        }}
        disabled={!forwardable.allowed}
        aria-label="Encaminhar mensagem"
        title={forwardable.allowed ? "Encaminhar mensagem" : forwardable.reason}
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-transparent text-ink-3 transition-[opacity,background-color,color] duration-150",
          "md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100 focus-visible:opacity-100",
          forwardable.allowed
            ? "hover:border-line hover:bg-surface hover:text-ink"
            : "cursor-not-allowed opacity-40",
        )}
      >
        <ForwardIcon className="h-3.5 w-3.5" />
      </button>
    ) : null;

  const replyAction =
    replyable ? (
      <button
        type="button"
        onClick={() => onReplyMessage?.(message)}
        aria-label="Responder mensagem"
        title="Responder mensagem"
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-transparent text-ink-3 transition-[opacity,background-color,color] duration-150",
          "md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100 focus-visible:opacity-100",
          "hover:border-line hover:bg-surface hover:text-ink",
        )}
      >
        <ReplyIcon className="h-3.5 w-3.5" />
      </button>
    ) : null;

  const deleteAction =
    deletable ? (
      <button
        type="button"
        onClick={() => onDeleteMessage?.(message)}
        aria-label="Excluir mensagem"
        title="Excluir mensagem"
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-transparent text-ink-3 transition-[opacity,background-color,color] duration-150",
          "md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100 focus-visible:opacity-100",
          "hover:border-line hover:bg-surface hover:text-ink hover:text-danger",
        )}
      >
        <TrashIcon className="h-3.5 w-3.5" />
      </button>
    ) : null;

  return (
    <div
      className={cn(
        "group/msg flex items-center gap-1.5 touch-pan-y",
        outbound ? "justify-end" : "justify-start",
      )}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {outbound && replyAction}
      {outbound && deleteAction}
      {outbound && forwardAction}
      <div
        className={cn(
          "relative max-w-[min(68ch,82%)] rounded-bubble px-2.5 py-1.5 text-bubble leading-[22px] shadow-sm",
          isFirstInGroup && "wa-message-tail",
          outbound
            ? "bg-bubble-out text-bubble-out-ink"
            : "border border-line bg-bubble-in text-ink",
          isFirstInGroup && (outbound ? "rounded-tr-tail" : "rounded-tl-tail"),
        )}
        data-direction={message.direction}
      >
        {message.is_forwarded && (
          <p
            className={cn(
              "mb-1 inline-flex items-center gap-1 text-[11px] italic leading-none",
              outbound ? "text-bubble-out-meta" : "text-ink-3",
            )}
          >
            <ForwardIcon className="h-3 w-3 shrink-0" />
            <span>Encaminhada</span>
          </p>
        )}
        {message.replied_to_message_id && (
          <QuoteReference
            message={message}
            sourceMessage={sourceMessage}
            outbound={outbound}
          />
        )}
        {showSender && !outbound && (
          <p className="mb-1 text-[11px] font-semibold text-primary">
            {message.sender_name ?? "Participante"}
          </p>
        )}
        {message.message_type === "text" ? (
          <MessageText content={message.content ?? ""} meta={meta} />
        ) : (
          <div>
            {message.content && (
              <p className="mb-1.5 whitespace-pre-wrap break-words text-bubble leading-[22px]">
                {message.content}
              </p>
            )}
            <AttachmentCard message={message} outbound={outbound} />
            <div className="mt-1 flex justify-end">{meta}</div>
          </div>
        )}
      </div>
      {!outbound && forwardAction}
      {!outbound && deleteAction}
      {!outbound && replyAction}
    </div>
  );
}

function MessageList({
  messages,
  centered,
  chatType,
  onForwardMessage,
  onReplyMessage,
  onDeleteMessage,
}: {
  messages: Message[];
  centered: boolean;
  chatType: "direct" | "group" | "broadcast";
  onForwardMessage?: (message: Message) => void;
  onReplyMessage?: (message: Message) => void;
  onDeleteMessage?: (message: Message) => void;
}) {
  const messagesById = new Map(messages.map((message) => [message.id, message]));

  return (
    <div className={cn("w-full px-4 pb-6 pt-4 sm:px-6", centered && "mx-auto max-w-[880px]")}>
      {messages.map((message, index) => {
        const prev = index > 0 ? messages[index - 1] : null;
        const day = message.sent_at.slice(0, 10);
        const prevDay = prev ? prev.sent_at.slice(0, 10) : "";
        const showSeparator = day !== prevDay;

        const prevTime = prev ? new Date(prev.sent_at).getTime() : 0;
        const currTime = new Date(message.sent_at).getTime();
        const groupedWithPrev =
          !showSeparator &&
          prev !== null &&
          prev.direction === message.direction &&
          Math.abs(currTime - prevTime) <= GROUP_WINDOW_MS;

        const isFirstInGroup = !groupedWithPrev;

        return (
          <div
            key={message.id}
            className={cn(
              index === 0 ? "mt-0" : showSeparator ? "mt-4" : groupedWithPrev ? "mt-0.5" : "mt-3",
            )}
          >
            {showSeparator && (
              <div className="mb-3 flex justify-center py-1">
                <span className="inline-flex h-6 items-center rounded-md bg-surface-2 px-3 text-[11px] uppercase font-medium text-ink-2">
                  {capitalizeFirst(formatDaySeparator(message.sent_at))}
                </span>
              </div>
            )}
            <MessageBubble
              message={message}
              sourceMessage={
                message.replied_to_message_id
                  ? messagesById.get(message.replied_to_message_id) ?? null
                  : null
              }
              isFirstInGroup={isFirstInGroup}
              showSender={chatType !== "direct"}
              onForwardMessage={onForwardMessage}
              onReplyMessage={onReplyMessage}
              onDeleteMessage={onDeleteMessage}
            />
          </div>
        );
      })}
    </div>
  );
}

function MessagesSkeleton({ centered }: { centered: boolean }) {
  return (
    <div className={cn("px-4 py-6 sm:px-6", centered && "mx-auto max-w-[880px]")}>
      <div
        role="status"
        aria-live="polite"
        className="mx-auto mb-6 flex w-fit items-center gap-2 rounded-full border border-primary-border bg-primary-tint px-4 py-2 text-xs font-medium text-primary"
      >
        <Spinner className="h-4 w-4 animate-spin" />
        <span>Carregando mensagens e sincronizando dados...</span>
      </div>
      <div className="space-y-3" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className={cn("flex", index % 2 === 0 ? "justify-start" : "justify-end")}>
            <Skeleton
              className={cn(
                "h-14 rounded-bubble",
                index === 0 ? "w-1/2 rounded-tl-tail" : index === 1 ? "w-2/5 rounded-tr-tail" : "w-3/5 rounded-tl-tail",
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConversationPanel({
  conversation,
  messages,
  quickReplies,
  loading,
  loadingOlder,
  hasMore,
  error,
  infoOpen,
  splitActive = false,
  active = true,
  onBack,
  onToggleInfo,
  onLoadOlder,
  onRetry,
  onSendMessage,
  onSendMedia,
  onForwardMessage,
  onReplyMessage,
  repliedTo,
  onCancelReply,
  onDeleteMessage,
}: ConversationPanelProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);

  // Safari iOS and Android browsers expose the on-screen keyboard through VisualViewport.
  // Lift the floating composer by the obscured area while keeping message history scrollable.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateKeyboardInset = () => {
      const inset = getVisualViewportKeyboardInset(window.innerHeight, viewport.height, viewport.offsetTop);
      setKeyboardInset(inset > 80 ? inset : 0);
    };
    updateKeyboardInset();
    viewport.addEventListener("resize", updateKeyboardInset);
    viewport.addEventListener("scroll", updateKeyboardInset);
    window.addEventListener("resize", updateKeyboardInset);
    return () => {
      viewport.removeEventListener("resize", updateKeyboardInset);
      viewport.removeEventListener("scroll", updateKeyboardInset);
      window.removeEventListener("resize", updateKeyboardInset);
    };
  }, []);
  const [search, setSearch] = useState("");
  const visibleMessages = useMemo(() => searchOpen && search.trim()
    ? messages.filter((m) => `${m.content ?? ""} ${m.media_filename ?? ""}`.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")))
    : messages, [messages, search, searchOpen]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const firstMessageId = messages.length > 0 ? messages[0].id : null;
  const lastMessageId = messages.length > 0 ? messages[messages.length - 1].id : null;
  const initializedConversationRef = useRef<string | null>(null);
  const firstMessageIdRef = useRef<string | null>(null);
  const lastMessageIdRef = useRef<string | null>(null);
  const olderLoadScrollHeightRef = useRef<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const atBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  loadingOlderRef.current = loadingOlder;
  const hasMessages = !loading && !error && messages.length > 0;
  const centered = !splitActive;

  const preferredScrollBehavior = (): ScrollBehavior =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    if (loadingOlder) {
      if (olderLoadScrollHeightRef.current === null) {
        olderLoadScrollHeightRef.current = element.scrollHeight;
      }
      return;
    }

    if (loading) return;

    if (initializedConversationRef.current !== conversation.id) {
      initializedConversationRef.current = conversation.id;
      firstMessageIdRef.current = firstMessageId;
      lastMessageIdRef.current = lastMessageId;
      olderLoadScrollHeightRef.current = null;
      element.scrollTop = element.scrollHeight;
      atBottomRef.current = true;
      setAtBottom(true);
      setHasNew(false);
      setNewCount(0);
      return;
    }

    if (olderLoadScrollHeightRef.current !== null) {
      const previousHeight = olderLoadScrollHeightRef.current;
      olderLoadScrollHeightRef.current = null;
      if (firstMessageId !== firstMessageIdRef.current) {
        element.scrollTop += element.scrollHeight - previousHeight;
      }
      firstMessageIdRef.current = firstMessageId;
      lastMessageIdRef.current = lastMessageId;
      return;
    }

    if (lastMessageId === lastMessageIdRef.current) {
      firstMessageIdRef.current = firstMessageId;
      return;
    }

    lastMessageIdRef.current = lastMessageId;
    firstMessageIdRef.current = firstMessageId;

    if (atBottom) {
      element.scrollTo({ top: element.scrollHeight, behavior: preferredScrollBehavior() });
      setHasNew(false);
      setNewCount(0);
    } else {
      setHasNew(true);
      setNewCount((count) => count + 1);
    }
  }, [firstMessageId, lastMessageId, conversation.id, loading, loadingOlder, atBottom]);

  useEffect(() => {
    const content = contentRef.current;
    const element = scrollRef.current;
    if (!content || !element || typeof ResizeObserver === "undefined") return;

    let lastHeight = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const height = entry.contentRect.height;
      if (height === lastHeight) return;
      const firstMeasurement = lastHeight === 0;
      lastHeight = height;
      if (firstMeasurement) return;
      if (loadingOlderRef.current) return;
      if (!atBottomRef.current) return;
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
      if (distance > 1) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [conversation.id, loading, error, hasMessages]);

  // When the virtual keyboard opens, reserve the obscured height in the history
  // and keep the latest message visible above the composer.
  useLayoutEffect(() => {
    if (keyboardInset <= 0 || !atBottomRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [keyboardInset]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distance < 80;
    atBottomRef.current = nearBottom;
    setAtBottom(nearBottom);
    if (nearBottom) {
      setHasNew(false);
      setNewCount(0);
    }
  };

  const scrollToBottom = () => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: preferredScrollBehavior(),
    });
    setHasNew(false);
    setNewCount(0);
  };

  const chatType = conversation.chat_type ?? "direct";

  return (
    <section
      aria-label={`Conversa com ${conversationDisplayName(conversation)}`}
      className="relative flex h-full min-h-0 min-w-0 flex-col bg-bg"
    >
      {/* Cabeçalho clicável estilo WhatsApp (64px) */}
      <header className="shrink-0 border-b border-line bg-surface-2 px-3 py-1.5 sm:px-4">
        <div className="flex min-h-[52px] items-center gap-2">
          <IconButton
            label="Voltar às conversas"
            onClick={onBack}
            variant="ghost"
            size="icon-md"
            className="lg:hidden"
          >
            <ArrowLeftIcon />
          </IconButton>

          <button
            type="button"
            onClick={onToggleInfo}
            aria-label={`Abrir informações de ${conversationDisplayName(conversation)}`}
            aria-expanded={infoOpen}
            aria-controls="customer-info-drawer"
            className={cn(
              "group/header flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors duration-150 ease-emphasized hover:bg-surface-2",
              infoOpen && "bg-surface-2",
            )}
          >
            <Avatar
              name={conversationDisplayName(conversation)}
              src={conversation.customer_avatar}
              size="md"
            />

            <span className="min-w-0 flex-1">
              <span data-contact-name className="block truncate text-[16px] font-medium text-ink">{conversationDisplayName(conversation)}</span>
              <span className="block truncate text-xs text-ink-2">{chatType === "group" ? "Grupo do WhatsApp" : chatType === "broadcast" ? "Lista de transmissão" : prettyPhone(conversation.customer_phone)}</span>
            </span>

            <ChevronRightIcon
              className={cn(
                "h-4 w-4 shrink-0 text-ink-3 opacity-0 transition-[opacity,transform] duration-150 group-hover/header:opacity-100 group-focus-visible/header:opacity-100",
                infoOpen && "rotate-90 opacity-100 text-primary",
              )}
            />
          </button>

          <div className="flex shrink-0 items-center gap-1">
            <IconButton label="Pesquisar na conversa" aria-expanded={searchOpen} onClick={() => setSearchOpen((open) => !open)}><Search className="h-5 w-5" /></IconButton>
          </div>
        </div>
      </header>

      {searchOpen && <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-4 py-2">
        <label className="sr-only" htmlFor={`chat-search-${conversation.id}`}>Pesquisar no histórico carregado</label>
        <input id={`chat-search-${conversation.id}`} type="search" autoFocus value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder="Pesquisar no histórico carregado" className="field h-9 min-w-0 flex-1" />
        <span className="text-xs tabular-nums text-ink-3">{visibleMessages.length}</span>
        <IconButton label="Fechar pesquisa na conversa" onClick={() => { setSearchOpen(false); setSearch(""); }}><X className="h-4 w-4" /></IconButton>
      </div>}
      {/* The canvas is decorative; the stream node and scroll anchors remain unchanged. */}
      <div className="wa-chat-canvas relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-label="Histórico de mensagens"
          onScroll={handleScroll}
          data-testid="conversation-scroll"
          className="h-full overflow-y-auto overscroll-contain pb-36 sm:pb-32"
          style={{ paddingBottom: getKeyboardAwareScrollPadding(keyboardInset) }}
        >
          {loading ? (
            <MessagesSkeleton centered={centered} />
          ) : error ? (
            <div className="flex h-full items-center justify-center px-6">
              <div className="max-w-sm rounded-lg border border-danger-border bg-surface p-6 text-center">
                <p className="text-body font-semibold text-ink">
                  Não foi possível carregar as mensagens
                </p>
                <p className="mt-1.5 text-aux leading-5 text-ink-2">{error}</p>
                <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
                  <RefreshIcon className="h-4 w-4" />
                  Tentar novamente
                </Button>
              </div>
            </div>
          ) : messages.length === 0 ? (
            <EmptyState
              className="h-full"
              icon={<MessageSquareIcon />}
              title="Sem mensagens registradas"
              description="Esta conversa ainda não tem mensagens. O histórico mostra apenas o que o WhatsApp entregou."
            />
          ) : (
            <div ref={contentRef}>
              {hasMore && (
                <div className="flex justify-center px-4 pt-4">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onLoadOlder}
                    loading={loadingOlder}
                    className="rounded-full"
                  >
                    {!loadingOlder && <RefreshIcon className="h-4 w-4" />}
                    {loadingOlder ? "Carregando histórico…" : "Carregar mensagens anteriores"}
                  </Button>
                </div>
              )}
              {searchOpen && visibleMessages.length === 0 && <p role="status" className="p-8 text-center text-body text-ink-2">Nenhuma mensagem encontrada no histórico carregado.</p>}
              <MessageList
                messages={visibleMessages}
                centered={centered}
                chatType={chatType}
                onForwardMessage={onForwardMessage}
                onReplyMessage={onReplyMessage}
                onDeleteMessage={onDeleteMessage}
              />
            </div>
          )}
        </div>

        {hasNew && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-4 left-1/2 flex h-9 -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-aux font-semibold text-ink shadow-e2 transition-colors hover:bg-surface-2"
          >
            <ArrowDownIcon className="h-4 w-4 text-primary" />
            <span>↓ Novas mensagens</span>
            {newCount > 0 && <span className="count-badge">{newCount}</span>}
          </button>
        )}
      </div>

      <div
        data-testid="conversation-composer-dock"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20"
        style={keyboardInset > 0 ? { transform: `translateY(-${keyboardInset}px)` } : undefined}
      >
        <div className="pointer-events-auto">
          <ConversationComposerFocus conversationId={conversation.id} active={active} suspended={infoOpen}>
            <MessageComposer
              quickReplies={quickReplies}
              requestScope={conversation.id}
              onSendMessage={chatType === "direct" ? onSendMessage : undefined}
              onSendMedia={chatType === "direct" ? onSendMedia : undefined}
              repliedTo={chatType === "direct" ? repliedTo ?? null : null}
              onCancelReply={chatType === "direct" ? onCancelReply : undefined}
              centered={centered}
              disabledReason={chatType === "direct"
                ? "O envio fica disponível quando uma conta WhatsApp estiver conectada"
                : "O envio pelo painel ainda não é suportado para grupos e listas de transmissão"}
            />
          </ConversationComposerFocus>
        </div>
      </div>
    </section>
  );
}
