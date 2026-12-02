"use client";

import { useEffect, useRef, useState } from "react";
import type { ConversationSummary, Message } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, MESSAGE_TYPE_LABELS } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";
import { formatDaySeparator, formatMessageTime } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton, Spinner } from "@/components/ui/feedback";
import {
  AlertIcon,
  AudioIcon,
  CheckCheckIcon,
  CheckIcon,
  ChevronLeftIcon,
  DownloadIcon,
  FileIcon,
  ImageIcon,
  InfoIcon,
  MessageSquareIcon,
  PhoneIcon,
  SendIcon,
  VideoIcon,
} from "@/components/ui/icons";

interface MessageViewerProps {
  conversation: ConversationSummary | null;
  messages: Message[];
  loading: boolean;
  error: string | null;
  mode: "supabase" | "demo";
  infoOpen: boolean;
  onBack: () => void;
  onToggleInfo: () => void;
  onSendMessage: (text: string) => Promise<void>;
}

function AttachmentCard({ message }: { message: Message }) {
  const Icon =
    message.message_type === "image"
      ? ImageIcon
      : message.message_type === "audio"
        ? AudioIcon
        : message.message_type === "video"
          ? VideoIcon
          : FileIcon;

  return (
    <div className="mt-1 max-w-xs rounded-xl border border-black/5 bg-white p-3 text-slate-700 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-slate-800">
            {message.media_filename ?? MESSAGE_TYPE_LABELS[message.message_type]}
          </p>
          <p className="text-xs text-slate-400">
            {formatBytes(message.media_size_bytes) ||
              MESSAGE_TYPE_LABELS[message.message_type]}
          </p>
        </div>
        <button
          type="button"
          disabled
          title="Download indisponível na demonstração"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300"
        >
          <DownloadIcon className="h-4 w-4" />
        </button>
      </div>
      {message.message_type === "image" && (
        <div className="mt-2 flex h-32 items-center justify-center rounded-lg bg-gradient-to-br from-slate-100 to-slate-200 text-slate-400">
          <ImageIcon className="h-6 w-6" />
        </div>
      )}
    </div>
  );
}

function MessageBubble({ message }: { message: Message }) {
  const outbound = message.direction === "outbound";
  const showStatus = outbound && message.status;

  return (
    <div
      className={cn(
        "flex animate-fade-in flex-col",
        outbound ? "items-end" : "items-start",
      )}
    >
      <div
        className={cn(
          "max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-sm",
          outbound
            ? "rounded-br-md bg-brand-600 text-white"
            : "rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-100",
        )}
      >
        {message.message_type === "text" ? (
          <p className="whitespace-pre-wrap break-words leading-relaxed">
            {message.content}
          </p>
        ) : (
          <>
            {message.content && (
              <p className="mb-1 whitespace-pre-wrap break-words">
                {message.content}
              </p>
            )}
            <AttachmentCard message={message} />
          </>
        )}
      </div>
      <div
        className={cn(
          "mt-1 flex items-center gap-1 px-1 text-[11px] text-slate-400",
          outbound ? "flex-row-reverse" : "flex-row",
        )}
      >
        <span>{formatMessageTime(message.sent_at)}</span>
        {showStatus && (
          <span className={outbound ? "text-brand-400" : "text-slate-300"}>
            {message.status === "read" ? (
              <CheckCheckIcon className="h-3.5 w-3.5" />
            ) : (
              <CheckIcon className="h-3.5 w-3.5" />
            )}
          </span>
        )}
      </div>
    </div>
  );
}

function MessageList({ messages }: { messages: Message[] }) {
  let lastDay = "";
  return (
    <div className="space-y-3 px-4 py-6 sm:px-6">
      {messages.map((m) => {
        const day = m.sent_at.slice(0, 10);
        const showSeparator = day !== lastDay;
        lastDay = day;
        return (
          <div key={m.id} className="space-y-3">
            {showSeparator && (
              <div className="sticky top-0 z-10 flex justify-center py-1">
                <span className="rounded-full bg-slate-200/80 px-3 py-0.5 text-xs font-medium capitalize text-slate-600 backdrop-blur">
                  {formatDaySeparator(m.sent_at)}
                </span>
              </div>
            )}
            <MessageBubble message={m} />
          </div>
        );
      })}
    </div>
  );
}

export function MessageViewer({
  conversation,
  messages,
  loading,
  error,
  mode,
  infoOpen,
  onBack,
  onToggleInfo,
  onSendMessage,
}: MessageViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    setDraft("");
    setSendError(null);
  }, [conversation?.id]);

  async function handleSend() {
    const text = draft.trim();
    if (!text || sending || mode !== "supabase") return;
    setSending(true);
    setSendError(null);
    try {
      await onSendMessage(text);
      setDraft("");
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Não foi possível confirmar o envio.");
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, conversation?.id, loading]);

  if (!conversation) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-slate-50">
        <EmptyState
          icon={<MessageSquareIcon className="h-6 w-6" />}
          title="Selecione uma conversa"
          description="Escolha uma conversa na lista à esquerda para visualizar o histórico de mensagens."
          className="h-full"
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* Cabeçalho da conversa */}
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="Voltar"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </button>
        <Avatar name={conversation.customer_name} src={conversation.customer_avatar} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-slate-900">
              {conversation.customer_name}
            </h2>
            {mode === "demo" && (
              <Badge variant="warning">Demonstração</Badge>
            )}
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <PhoneIcon className="h-3 w-3" />
            <span>{conversation.customer_phone}</span>
            <span className="px-1">·</span>
            <span className="truncate">{conversation.seller_name}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleInfo}
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-lg lg:hidden",
            infoOpen ? "bg-brand-50 text-brand-600" : "text-slate-500 hover:bg-slate-100",
          )}
          aria-label="Informações do cliente"
        >
          <InfoIcon className="h-5 w-5" />
        </button>
      </header>

      {/* Histórico */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="space-y-4 px-4 py-6 sm:px-6">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={cn(
                  "flex",
                  i % 2 === 0 ? "justify-start" : "justify-end",
                )}
              >
                <Skeleton
                  className={cn(
                    "h-14 rounded-2xl",
                    i % 2 === 0 ? "w-2/3" : "w-1/2",
                  )}
                />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center px-6">
            <div className="flex max-w-sm items-start gap-2 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Não foi possível carregar as mensagens: {error}</span>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquareIcon className="h-6 w-6" />}
            title="Sem mensagens"
            description="Esta conversa ainda não possui mensagens registradas."
            className="h-full"
          />
        ) : (
          <MessageList messages={messages} />
        )}
      </div>

      {/* Envio de texto pelo telefone associado à conversa */}
      <div className="border-t border-slate-200 bg-white px-4 py-3">
        <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-50">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void handleSend();
              }
            }}
            rows={1}
            maxLength={4096}
            disabled={mode !== "supabase" || sending}
            placeholder={mode === "supabase" ? "Escreva uma mensagem..." : "Envio disponível na conta conectada"}
            className="max-h-32 min-h-9 flex-1 resize-y bg-transparent py-1.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed disabled:opacity-60"
            aria-label="Mensagem"
          />
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={mode !== "supabase" || sending || !draft.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
            aria-label="Enviar mensagem"
            title="Enviar mensagem"
          >
            {sending ? <Spinner /> : <SendIcon className="h-4 w-4" />}
          </button>
        </div>
        {sendError && (
          <p role="alert" className="mt-2 text-xs text-rose-600">{sendError}</p>
        )}
        {mode === "demo" && (
          <p className="mt-2 text-xs text-slate-400">O envio fica disponível quando uma conta WhatsApp estiver conectada.</p>
        )}
        <p className="mt-1 text-[11px] text-slate-400">Enter envia · Shift+Enter quebra a linha. Em caso de falha de confirmação, confira a conversa antes de tentar novamente.</p>
      </div>
    </div>
  );
}
