"use client";

import { useState } from "react";
import type { Message } from "@/lib/types";
import { MESSAGE_TYPE_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import {
  AudioIcon,
  FileIcon,
  ImageIcon,
  MessageSquareIcon,
  TrashIcon,
  VideoIcon,
} from "@/components/ui/icons";
import { Dialog } from "@/components/ui/overlay";

export interface DeleteMessageDialogProps {
  open: boolean;
  message: Message | null;
  onClose: () => void;
  onConfirm: (message: Message) => Promise<{ ok: boolean; error?: string }>;
}

function getMessagePreviewLabel(message: Message): string {
  const text = message.content?.trim();
  if (message.message_type === "text") {
    return text || "Mensagem de texto";
  }
  const typeLabel = MESSAGE_TYPE_LABELS[message.message_type] ?? "Anexo";
  const filePart = message.media_filename ? ` · ${message.media_filename}` : "";
  if (text) return `${typeLabel}${filePart}: ${text}`;
  return `${typeLabel}${filePart}`;
}

function MessageTypePreviewIcon({ type }: { type: Message["message_type"] }) {
  switch (type) {
    case "image":
      return <ImageIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "video":
      return <VideoIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "audio":
      return <AudioIcon className="h-4 w-4 shrink-0 text-primary" />;
    case "document":
      return <FileIcon className="h-4 w-4 shrink-0 text-primary" />;
    default:
      return <MessageSquareIcon className="h-4 w-4 shrink-0 text-primary" />;
  }
}

/**
 * Diálogo de confirmação de exclusão de mensagem (#145).
 *
 * O escopo é explicitamente APENAS LOCAL: o Baileys 7.0.0 não oferece
 * exclusão de mensagens (nem para-mim, nem para-todos), então a ação oculta
 * a mensagem do painel e deixa claro que ela permanece no WhatsApp.
 */
export function DeleteMessageDialog({
  open,
  message,
  onClose,
  onConfirm,
}: DeleteMessageDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (!message) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onConfirm(message);
      if (!result.ok) {
        setError(result.error ?? "Não foi possível excluir a mensagem.");
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível excluir a mensagem.");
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
      title="Excluir mensagem"
      description="Esta ação remove a mensagem apenas do painel local."
      icon={<TrashIcon className="h-5 w-5" />}
      size="sm"
      disableOverlayClose={submitting}
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            onClick={() => void handleConfirm()}
            loading={submitting}
            disabled={submitting}
          >
            {!submitting && <TrashIcon className="h-4 w-4" />}
            {submitting ? "Excluindo…" : "Excluir do painel"}
          </Button>
        </div>
      }
    >
      {message && (
        <div className={cn("space-y-3")}>
          <div className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-2 px-3.5 py-2.5">
            <span className="mt-0.5">
              <MessageTypePreviewIcon type={message.message_type} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-caption font-semibold uppercase tracking-wide text-ink-3">
                Mensagem selecionada
              </p>
              <p className="mt-0.5 line-clamp-2 break-words text-body text-ink">
                {getMessagePreviewLabel(message)}
              </p>
            </div>
          </div>

          <Alert tone="warning" title="Escopo: exclusão local apenas">
            A mensagem será removida do histórico visual do painel, mas{" "}
            <strong>permanecerá no WhatsApp</strong> e em outros dispositivos. O
            registro e a auditora são preservados. Exclusão para todos (revogação)
            não é suportada pela integração Baileys atual.
          </Alert>

          {error && (
            <Alert tone="danger" title="Falha ao excluir">
              {error}
            </Alert>
          )}
        </div>
      )}
    </Dialog>
  );
}
