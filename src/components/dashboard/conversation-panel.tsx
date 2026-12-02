"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";
import type { ConversationSummary, Message, QuickReply } from "@/lib/types";
import {
  ACCOUNT_TYPE_LABELS,
  CONNECTION_STATUS_LABELS,
  CONVERSATION_STATUS_LABELS,
  MESSAGE_TYPE_LABELS,
} from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";
import { prettyPhone } from "@/lib/design";
import { formatDaySeparator, formatMessageTime } from "@/lib/format";
import { connectionTone, conversationTone } from "@/lib/status";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState, Skeleton, Spinner } from "@/components/ui/feedback";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  AudioIcon,
  CheckCheckIcon,
  CheckIcon,
  DownloadIcon,
  FileIcon,
  ImageIcon,
  MessageSquareIcon,
  PanelRightIcon,
  ChevronDownIcon,
  PhoneIcon,
  RefreshIcon,
  VideoIcon,
  XIcon,
} from "@/components/ui/icons";
import { MessageComposer } from "./message-composer";
import { TagChips } from "./tag-chips";
import type { ConversationTag } from "@/lib/types";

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
  canSplit?: boolean;
  splitMode?: boolean;
  onToggleSplit?: () => void;
  onBack: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleInfo: () => void;
  onLoadOlder: () => void;
  onRetry: () => void;
  /** Envio real pelo telefone da conversa (integrado à produção). */
  onSendMessage?: (text: string) => Promise<void>;
}

const URL_SPLIT = /(https?:\/\/[^\s<]+)/g;

function MessageText({ content }: { content: string }) {
  const parts = content.split(URL_SPLIT);
  return (
    <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.55]">
      {parts.map((part, index) =>
        part.startsWith("http") ? (
          <a
            key={`${part}-${index}`}
            href={part}
            target="_blank"
            rel="noreferrer noopener"
            className="underline decoration-current/40 underline-offset-2 transition-opacity hover:opacity-80"
          >
            {part}
          </a>
        ) : (
          <span key={`text-${index}`}>{part}</span>
        ),
      )}
    </p>
  );
}

function AttachmentCard({ message, outbound }: { message: Message; outbound: boolean }) {
  const Icon =
    message.message_type === "image"
      ? ImageIcon
      : message.message_type === "audio"
        ? AudioIcon
        : message.message_type === "video"
          ? VideoIcon
          : FileIcon;
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaState, setMediaState] = useState<"loading" | "pending" | "ready" | "failed" | "unavailable">("loading");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    if (!["image", "audio", "video"].includes(message.message_type) || !message.media_download_status) {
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

        const result = await response.json() as { url?: string };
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
  }, [message.conversation_id, message.id, message.message_type, message.media_download_status]);

  return (
    <div
      className={cn(
        "mt-1.5 max-w-sm rounded-xl p-2.5",
        outbound
          ? "bg-white/12 ring-1 ring-inset ring-white/15"
          : "bg-raised ring-1 ring-inset ring-line",
      )}
    >
      <div className="flex items-center gap-2.5">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
            outbound ? "bg-white/15 text-white" : "bg-surface text-ink-subtle ring-1 ring-line",
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-medium">
            {message.media_filename ?? MESSAGE_TYPE_LABELS[message.message_type]}
          </p>
          <p className={cn("text-[11px]", outbound ? "text-white/70" : "text-ink-faint")}>
            {formatBytes(message.media_size_bytes) || MESSAGE_TYPE_LABELS[message.message_type]}
            {mediaState === "pending" || mediaState === "loading" ? " · preparando" : ""}
            {mediaState === "failed" || mediaState === "unavailable" ? " · indisponível" : ""}
          </p>
        </div>
        {mediaUrl ? (
          <a
            href={mediaUrl}
            target="_blank"
            rel="noreferrer noopener"
            download={message.media_filename ?? undefined}
            aria-label="Abrir ou baixar mídia"
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg",
              outbound ? "text-white/85 hover:bg-white/10" : "text-ink-subtle hover:bg-surface",
            )}
          >
            <DownloadIcon className="h-4 w-4" />
          </a>
        ) : (
          <span className={cn("flex h-7 w-7 items-center justify-center", outbound ? "text-white/45" : "text-ink-faint")}>
            {mediaState === "pending" || mediaState === "loading" ? <Spinner className="h-3.5 w-3.5" /> : <DownloadIcon className="h-4 w-4" />}
          </span>
        )}
      </div>

      {mediaUrl && message.message_type === "image" && (
        <div className="mt-2 overflow-hidden rounded-lg bg-surface">
          <Image
            src={mediaUrl}
            alt={message.content || message.media_filename || "Imagem recebida"}
            width={640}
            height={480}
            unoptimized
            className="h-auto max-h-80 w-full object-contain"
          />
        </div>
      )}

      {mediaUrl && message.message_type === "audio" && (
        <div className="mt-2 flex h-14 w-full items-center rounded-lg bg-surface px-3 ring-1 ring-line">
          <audio
            controls
            preload="metadata"
            src={mediaUrl}
            className="w-full"
          />
        </div>
      )}

      {mediaUrl && message.message_type === "video" && (
        <video
          controls={!message.media_is_gif}
          autoPlay={message.media_is_gif === true}
          loop={message.media_is_gif === true}
          muted={message.media_is_gif === true}
          playsInline
          preload="metadata"
          src={mediaUrl}
          className="mt-2 max-h-80 w-full rounded-lg bg-black"
        />
      )}

      {/* Reserva de altura estável enquanto a URL assinada não chegou: evita
          o salto que escondia as últimas mensagens após o posicionamento
          inicial. A proporção dos placeholders segue a capa usada na
          renderização final (imagem 4:3 limitada a max-h-80, vídeo 16:9). */}
      {!mediaUrl && message.message_type === "image" && (
        <div className={cn(
          "mt-2 flex aspect-[4/3] max-h-80 w-full items-center justify-center rounded-lg",
          outbound ? "bg-white/10 text-white/50" : "bg-surface text-ink-faint ring-1 ring-line",
        )}>
          <ImageIcon className="h-6 w-6" />
        </div>
      )}

      {!mediaUrl && message.message_type === "audio" && (
        <div className={cn(
          "mt-2 flex h-14 w-full items-center justify-center rounded-lg",
          outbound ? "bg-white/10 text-white/50" : "bg-surface text-ink-faint ring-1 ring-line",
        )}>
          <AudioIcon className="h-5 w-5" />
        </div>
      )}

      {!mediaUrl && message.message_type === "video" && (
        <div className={cn(
          "mt-2 flex aspect-video max-h-80 w-full items-center justify-center rounded-lg bg-black",
          outbound ? "text-white/50" : "text-ink-faint",
        )}>
          <VideoIcon className="h-6 w-6" />
        </div>
      )}
    </div>
  );
}
function MessageBubble({ message }: { message: Message }) {
  const outbound = message.direction === "outbound";
  const showStatus = outbound && message.status;

  return (
    <div className={cn("flex animate-fade-in", outbound ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "bubble animate-slide-up",
          outbound ? "bubble-outbound" : "bubble-inbound",
        )}
      >
        {message.message_type !== "text" && message.content && (
          <p className="mb-1 whitespace-pre-wrap break-words text-[13.5px] leading-[1.55]">
            {message.content}
          </p>
        )}
        {message.message_type === "text" ? (
          <MessageText content={message.content ?? ""} />
        ) : (
          <AttachmentCard message={message} outbound={outbound} />
        )}
        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[10.5px] tabular-nums",
            outbound ? "text-white/80" : "text-ink-subtle",
          )}
        >
          <span>{formatMessageTime(message.sent_at)}</span>
          {showStatus && (
            <span title={message.status === "read" ? "Lida" : message.status === "failed" ? "Falha no envio" : "Enviada"}>
              {message.status === "read" ? (
                <CheckCheckIcon className="h-3.5 w-3.5" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5" />
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function MessageList({ messages }: { messages: Message[] }) {
  let lastDay = "";
  return (
    <div className="space-y-2.5 px-4 pb-6 pt-4 sm:px-6">
      {messages.map((message) => {
        const day = message.sent_at.slice(0, 10);
        const showSeparator = day !== lastDay;
        lastDay = day;
        return (
          <div key={message.id} className="space-y-2.5">
            {showSeparator && (
              <div className="flex items-center gap-3 py-2">
                <span className="h-px flex-1 bg-line/80" aria-hidden />
                <span className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-ink-subtle ring-1 ring-line first-letter:uppercase">
                  {formatDaySeparator(message.sent_at)}
                </span>
                <span className="h-px flex-1 bg-line/80" aria-hidden />
              </div>
            )}
            <MessageBubble message={message} />
          </div>
        );
      })}
    </div>
  );
}

function MessagesSkeleton() {
  return (
    <div className="space-y-4 px-4 py-6 sm:px-6" aria-hidden>
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className={cn("flex", index % 2 === 0 ? "justify-start" : "justify-end")}>
          <Skeleton
            className={cn(
              "h-12 rounded-2xl",
              index % 3 === 0 ? "w-3/5" : "w-2/5",
              index % 2 === 0 ? "rounded-bl-md" : "rounded-br-md",
            )}
          />
        </div>
      ))}
    </div>
  );
}

export function ConversationPanel({
  conversation,
  messages,
  tags,
  quickReplies,
  loading,
  loadingOlder,
  hasMore,
  error,
  mode,
  infoOpen,
  onBack,
  onClose,
  onMinimize,
  onToggleInfo,
  onLoadOlder,
  onRetry,
  onSendMessage,
}: ConversationPanelProps) {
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
  // Espelho de atBottom para o ResizeObserver decidir sem recriar o observer
  // (e sem capturar valor obsoleto em closure).
  const atBottomRef = useRef(true);
  const loadingOlderRef = useRef(false);
  loadingOlderRef.current = loadingOlder;
  const hasMessages = !loading && !error && messages.length > 0;

  // `behavior: "smooth"` em JS ignora o CSS `scroll-behavior` (e, portanto, a
  // preferência reduced-motion). Respeitar explicitamente.
  const preferredScrollBehavior = (): ScrollBehavior =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";


  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    // Captura a altura antes da resposta de paginação alterar o DOM.
    if (loadingOlder) {
      if (olderLoadScrollHeightRef.current === null) {
        olderLoadScrollHeightRef.current = element.scrollHeight;
      }
      return;
    }

    if (loading) return;

    // Na primeira renderização com o histórico pronto (ou ao trocar de chat),
    // posiciona no fim antes da pintura, sem animar o histórico desde o topo.
    if (initializedConversationRef.current !== conversation.id) {
      initializedConversationRef.current = conversation.id;
      firstMessageIdRef.current = firstMessageId;
      lastMessageIdRef.current = lastMessageId;
      olderLoadScrollHeightRef.current = null;
      element.scrollTop = element.scrollHeight;
      atBottomRef.current = true;
      setAtBottom(true);
      setHasNew(false);
      return;
    }

    // Ao anexar mensagens antigas no topo, compensa o aumento da altura para
    // manter exatamente o mesmo conteúdo visível na mesma posição.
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

    // Mudança apenas no primeiro ID também pode ocorrer por reconciliação;
    // não deve provocar auto-scroll nem alterar o ponto de leitura.
    if (lastMessageId === lastMessageIdRef.current) {
      firstMessageIdRef.current = firstMessageId;
      return;
    }

    lastMessageIdRef.current = lastMessageId;
    firstMessageIdRef.current = firstMessageId;

    // Só acompanha mensagens novas quando o usuário já estava no fim.
    if (atBottom) {
      element.scrollTo({ top: element.scrollHeight, behavior: preferredScrollBehavior() });
      setHasNew(false);
    } else {
      setHasNew(true);
    }
  }, [firstMessageId, lastMessageId, conversation.id, loading, loadingOlder, atBottom]);

  /**
   * C1/C3 — reancoragem por mudança REAL de altura do conteúdo.
   *
   * Mídia (imagem/áudio/vídeo) monta depois que a URL assinada chega e o
   * placeholder cresce para o tamanho final; o efeito por IDs não enxerga
   * isso (nenhum ID muda) e o fundo real descia sem correção, escondendo as
   * mensagens mais recentes atrás do campo de digitação. O ResizeObserver
   * observa o conteúdo interno e, enquanto o usuário está no fundo (ou logo
   * após o posicionamento inicial), reaplica `scrollTop = scrollHeight`
   * SEM animação — assim rajadas do Realtime não perseguem um alvo
   * obsoleto de `scrollTo({ behavior: "smooth" })`.
   *
   * - Usuário lendo mensagens antigas (`atBottom === false`): não reancora.
   * - `loadingOlder`: observer fica em pausa; a compensação de altura da
   *   paginação (`olderLoadScrollHeightRef`) permanece a única fonte.
   * - Sem loop: ajustar o `scrollTop` do contêiner não altera a altura do
   *   conteúdo observado; alturas repetidas e a primeira medição são
   *   ignoradas.
   */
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

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    const nearBottom = distance < 80;
    atBottomRef.current = nearBottom;
    setAtBottom(nearBottom);
    if (nearBottom) setHasNew(false);
  };

  const scrollToBottom = () => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: preferredScrollBehavior(),
    });
    setHasNew(false);
  };

  return (
    <section
      aria-label={`Conversa com ${conversation.customer_name}`}
      className="flex h-full min-h-0 flex-col bg-canvas"
    >
      <header className="shrink-0 border-b border-line bg-surface/95 backdrop-blur">
        <div className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
          <IconButton
            label="Voltar ao quadro"
            onClick={onBack}
            variant="ghost"
            className="lg:hidden"
          >
            <ArrowLeftIcon />
          </IconButton>

          <Avatar
            name={conversation.customer_name}
            src={conversation.customer_avatar}
            size="md"
            statusDot={conversation.connection_status === "connected" ? "online" : "offline"}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold tracking-tight text-ink">
                {conversation.customer_name}
              </h2>
              <StatusPill
                tone={conversationTone(conversation.status)}
                label={CONVERSATION_STATUS_LABELS[conversation.status]}
                className="hidden sm:inline-flex"
              />
              {mode === "demo" && (
                <span className="hidden rounded-full bg-warning-soft px-2 py-0.5 text-[10.5px] font-semibold text-warning sm:inline">
                  Demonstração
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-ink-subtle">
              <PhoneIcon className="h-3 w-3 shrink-0" />
              <span className="truncate tabular-nums">{prettyPhone(conversation.customer_phone)}</span>
              <span className="text-ink-faint">·</span>
              <span
                className="inline-flex min-w-0 items-center gap-1"
                title={`${conversation.connection_phone} · ${CONNECTION_STATUS_LABELS[conversation.connection_status]}`}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    conversation.connection_status === "connected"
                      ? "bg-success"
                      : conversation.connection_status === "error"
                        ? "bg-danger"
                        : "bg-ink-faint",
                  )}
                />
                <span className="truncate">
                  {ACCOUNT_TYPE_LABELS[conversation.connection_type]} · {conversation.connection_phone}
                </span>
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton label="Minimizar conversa" onClick={onMinimize} variant="ghost">
              <ChevronDownIcon />
            </IconButton>
            <IconButton label="Fechar conversa" onClick={onClose} variant="ghost">
              <XIcon />
            </IconButton>
            <IconButton
              label={infoOpen ? "Fechar informações do cliente" : "Informações do cliente"}
              onClick={onToggleInfo}
              variant={infoOpen ? "soft" : "ghost"}
              aria-expanded={infoOpen}
              aria-controls="customer-info-drawer"
            >
              <PanelRightIcon />
            </IconButton>
          </div>
        </div>

        {(conversation.tag_ids?.length ?? 0) > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto px-3 pb-2.5 sm:px-4 lg:pl-[3.75rem]">
            <TagChips tags={tags} tagIds={conversation.tag_ids} max={4} />
          </div>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          data-testid="conversation-scroll"
          className="h-full overflow-y-auto overscroll-contain"
        >
          {loading ? (
            <MessagesSkeleton />
          ) : error ? (
            <div className="flex h-full items-center justify-center px-6">
              <div className="max-w-sm rounded-panel border border-danger/20 bg-surface p-5 text-center shadow-card">
                <p className="text-sm font-semibold text-ink">Não foi possível carregar as mensagens</p>
                <p className="mt-1 text-[13px] leading-6 text-ink-muted">{error}</p>
                <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
                  <RefreshIcon className="h-3.5 w-3.5" />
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
                    disabled={loadingOlder}
                    className="rounded-full"
                  >
                    {loadingOlder ? <Spinner className="h-3.5 w-3.5" /> : <RefreshIcon className="h-3.5 w-3.5" />}
                    {loadingOlder ? "Carregando histórico…" : "Carregar mensagens anteriores"}
                  </Button>
                </div>
              )}
              <MessageList messages={messages} />
            </div>
          )}
        </div>

        {hasNew && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[11.5px] font-medium text-white shadow-pop transition-transform hover:-translate-y-0.5"
          >
            <ArrowDownIcon className="h-3.5 w-3.5" />
            Novas mensagens
          </button>
        )}
      </div>

      <MessageComposer
        quickReplies={quickReplies}
        onSendMessage={onSendMessage}
        disabledReason="O envio fica disponível quando uma conta WhatsApp estiver conectada"
      />
    </section>
  );
}
