"use client";

import { useEffect, useMemo, useState } from "react";
import type { ConversationSummary, Message } from "@/lib/types";
import { MESSAGE_TYPE_LABELS } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { conversationDisplayName } from "./display-name";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import {
  AudioIcon,
  CheckIcon,
  FileIcon,
  ForwardIcon,
  ImageIcon,
  MessageSquareIcon,
  VideoIcon,
} from "@/components/ui/icons";
import { SearchInput } from "@/components/ui/inputs";
import { Dialog } from "@/components/ui/overlay";

export interface ForwardMessageDialogProps {
  open: boolean;
  message: Message | null;
  sourceConversationId: string | null;
  conversations: ConversationSummary[];
  onClose: () => void;
  onConfirm: (targetConversationIds: string[], requestIds: Record<string, string>) => Promise<{ succeededIds: string[]; failed: Array<{ targetId: string; error: string }> }>;
}

function getMessagePreviewLabel(message: Message): string {
  const text = message.content?.trim();
  if (message.message_type === "text") {
    return text || "Mensagem de texto";
  }
  const typeLabel = MESSAGE_TYPE_LABELS[message.message_type] ?? "Anexo";
  const filePart = message.media_filename ? ` · ${message.media_filename}` : "";
  if (text) {
    return `${typeLabel}${filePart}: ${text}`;
  }
  return `${typeLabel}${filePart}`;
}

function MessageTypePreviewIcon({ type }: { type: Message["message_type"] }) {
  switch (type) {
    case "image":
      return <ImageIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "audio":
      return <AudioIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "video":
      return <VideoIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "document":
      return <FileIcon className="h-4 w-4 shrink-0 text-primary" />;
    default:
      return <MessageSquareIcon className="h-4 w-4 shrink-0 text-primary" />;
  }
}

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function isMessageForwardable(message: Message): {
  allowed: boolean;
  reason?: string;
} {
  if (message.message_type === "text") {
    if (!message.content?.trim()) {
      return { allowed: false, reason: "Mensagem vazia não pode ser encaminhada." };
    }
    return { allowed: true };
  }
  if (["image", "audio", "video", "document"].includes(message.message_type)) {
    if (message.media_download_status !== "ready") {
      return {
        allowed: false,
        reason: "A mídia precisa estar disponível antes de ser encaminhada.",
      };
    }
    return { allowed: true };
  }
  return { allowed: false, reason: "Este tipo de mensagem não pode ser encaminhado." };
}

export function getTargetEligibility(conversation: ConversationSummary): {
  eligible: boolean;
  reason?: string;
} {
  const chatType = conversation.chat_type ?? "direct";
  if (chatType === "group") {
    return { eligible: false, reason: "Grupo — sem envio pelo painel" };
  }
  if (chatType === "broadcast") {
    return { eligible: false, reason: "Lista de transmissão — sem envio" };
  }
  if (!conversation.customer_phone) {
    return { eligible: false, reason: "Telefone indisponível" };
  }
  if (conversation.connection_status !== "connected") {
    return { eligible: false, reason: "Conexão desconectada" };
  }
  return { eligible: true };
}

export function ForwardMessageDialog({
  open,
  message,
  sourceConversationId,
  conversations,
  onClose,
  onConfirm,
}: ForwardMessageDialogProps) {
  const [query, setQuery] = useState("");
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [requestIds, setRequestIds] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Array<{ targetId: string; error: string }>>([]);
  const [succeededIds, setSucceededIds] = useState<string[]>([]);
  const [completed, setCompleted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedTargetIds([]);
    setRequestIds({});
    setFailed([]);
    setSucceededIds([]);
    setCompleted(false);
    setSubmitting(false);
    setError(null);
  }, [open, message?.id]);

  const filteredConversations = useMemo(() => {
    const normalizedQuery = normalizeSearch(query);
    return conversations
      .filter((conv) => {
        if (!normalizedQuery) return true;
        const haystack = normalizeSearch(
          `${conv.customer_name} ${conv.chat_name ?? ""} ${conv.customer_phone} ${conv.seller_name} ${conv.connection_phone}`,
        );
        return haystack.includes(normalizedQuery);
      })
      .slice()
      .sort((a, b) => {
        const aEligible = getTargetEligibility(a).eligible ? 0 : 1;
        const bEligible = getTargetEligibility(b).eligible ? 0 : 1;
        if (aEligible !== bEligible) return aEligible - bEligible;
        const aCurrent = a.id === sourceConversationId ? 1 : 0;
        const bCurrent = b.id === sourceConversationId ? 1 : 0;
        if (aCurrent !== bCurrent) return aCurrent - bCurrent;
        return (Date.parse(b.last_message_at ?? "") || 0) - (Date.parse(a.last_message_at ?? "") || 0);
      });
  }, [conversations, query, sourceConversationId]);

  const selectedCount = selectedTargetIds.length;

  const handleSelectTarget = (targetId: string) => {
    if (submitting || targetId === sourceConversationId) return;
    const alreadySelected = selectedTargetIds.includes(targetId);
    setSelectedTargetIds((current) => alreadySelected
      ? current.filter((id) => id !== targetId)
      : [...current, targetId]);
    if (!alreadySelected) {
      setRequestIds((current) => ({ ...current, [targetId]: crypto.randomUUID() }));
    }
    setFailed((current) => current.filter((item) => item.targetId !== targetId));
    setError(null);
  };

  const handleConfirm = async (retryOnly = false) => {
    if (!message || submitting) return;
    const targetIds = retryOnly ? failed.map((item) => item.targetId) : selectedTargetIds;
    if (targetIds.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onConfirm(targetIds, requestIds);
      setSucceededIds((current) => [...new Set([...current, ...result.succeededIds])]);
      setFailed(result.failed);
      if (result.failed.length === 0) setCompleted(true);
      else setError(result.succeededIds.length + " contato(s) receberam a mensagem; " + result.failed.length + " falharam. Você pode tentar novamente somente os que falharam.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível confirmar o encaminhamento.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      className="wa-workspace"
      open={open && Boolean(message)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="Encaminhar mensagem"
      description="Selecione um ou mais contatos individuais com WhatsApp conectado."
      icon={<ForwardIcon className="h-5 w-5" />}
      size="lg"
      disableOverlayClose={submitting}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
          <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            className="w-full sm:w-auto sm:min-w-[220px]"
            variant="primary"
            onClick={() => completed ? onClose() : void handleConfirm(failed.length > 0)}
            loading={submitting}
            disabled={(!selectedCount && !failed.length) || submitting}
          >
            {!submitting && <ForwardIcon className="h-4 w-4" />}
            {submitting
              ? "Encaminhando…"
              : completed
                ? "Concluir"
                : failed.length > 0
                  ? `Tentar novamente (${failed.length})`
                  : `Encaminhar para ${selectedCount} contato(s)`}
          </Button>
        </div>
      }
    >
      {message && (
        <div className="space-y-3.5 sm:space-y-4">
          <div className="flex min-w-0 items-start gap-3 rounded-xl border border-line bg-surface-2 p-3 sm:gap-3.5 sm:px-4 sm:py-3">
            <span className="mt-0.5">
              <MessageTypePreviewIcon type={message.message_type} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">
                Mensagem selecionada
              </p>
              <p className="mt-1 line-clamp-2 break-words text-sm leading-5 text-ink sm:text-body">
                {getMessagePreviewLabel(message)}
              </p>
            </div>
          </div>

          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Buscar por cliente, telefone ou vendedor…"
            label="Buscar conversa de destino"
          />

          {error && (
            <Alert tone="danger" title="Falha ao encaminhar">
              {error}
            </Alert>
          )}

          <div
            role="listbox"
            aria-label="Conversas disponíveis para encaminhamento"
            aria-multiselectable="true"
            className="min-h-[180px] max-h-[min(46dvh,420px)] space-y-1 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-1.5 sm:max-h-[420px]"
          >
            {filteredConversations.length === 0 ? (
              <p className="px-3 py-6 text-center text-body text-ink-3">
                Nenhuma conversa encontrada para esta busca.
              </p>
            ) : (
              filteredConversations.map((conv) => {
                const eligibility = getTargetEligibility(conv);
                const selected = selectedTargetIds.includes(conv.id);
                const isSource = conv.id === sourceConversationId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={!eligibility.eligible || isSource || submitting}
                    onClick={() => handleSelectTarget(conv.id)}
                    className={cn(
                      "flex min-h-14 w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left transition-colors sm:gap-3 sm:px-3",
                      selected
                        ? "bg-primary-tint text-ink ring-1 ring-primary-border"
                        : eligibility.eligible && !isSource
                          ? "hover:bg-surface-2 text-ink"
                          : "cursor-not-allowed opacity-55 text-ink-2",
                    )}
                  >
                    <Avatar
                      name={conversationDisplayName(conv)}
                      src={conv.customer_avatar}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-body font-semibold">
                          {conversationDisplayName(conv)}
                        </span>
                      </div>
                      <p className="truncate text-caption tabular-nums text-ink-3">
                        {conv.customer_phone ? prettyPhone(conv.customer_phone) : "Sem telefone"}
                        {" · "}
                        {conv.seller_name} ({prettyPhone(conv.connection_phone)})
                      </p>
                    </div>
                    {isSource ? (
                      <StatusPill tone="neutral" label="Esta é a conversa atual" />
                    ) : eligibility.eligible ? (
                      <span
                        className={cn(
                          "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border",
                          selected
                            ? "border-primary bg-primary text-on-primary"
                            : "border-line-strong bg-surface",
                        )}
                        aria-hidden="true"
                      >
                        {selected && <CheckIcon className="h-3.5 w-3.5" />}
                      </span>
                    ) : (
                      <StatusPill tone="warning" label={eligibility.reason ?? "Indisponível"} />
                    )}
                  </button>
                );
              })
            )}
          </div>
          {failed.length > 0 && (
            <div className="space-y-1 rounded-lg border border-danger-border bg-danger-tint px-3 py-2 text-caption">
              <p className="font-semibold text-danger">Falha por destinatário</p>
              {failed.map((item) => (
                <p key={item.targetId} className="text-danger">
                  {(conversations.find((conv) => conv.id === item.targetId)?.customer_name ?? "Contato") + ": " + item.error}
                </p>
              ))}
            </div>
          )}
          {succeededIds.length > 0 && (
            <div className="space-y-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-caption">
              <p className="font-semibold text-success">Enviado com sucesso</p>
              {succeededIds.map((id) => (
                <p key={id} className="text-success">
                  {conversations.find((conv) => conv.id === id)?.customer_name ?? "Contato"}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
