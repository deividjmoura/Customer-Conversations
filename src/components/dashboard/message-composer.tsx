"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { QuickReply } from "@/lib/types";
import {
  applyQuickReply,
  detectQuickReplyTrigger,
  filterQuickReplies,
  type QuickReplyTrigger,
} from "@/lib/quick-replies";
import { cn } from "@/lib/utils";
import { SendIcon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/feedback";
import { Kbd } from "@/components/ui/kbd";

interface MessageComposerProps {
  quickReplies: QuickReply[];
  disabledReason?: string;
  /**
   * Envio real pelo número da conversa (integrado à produção).
   * Quando ausente, o compositor permanece somente rascunho. Selecionar uma
   * resposta rápida NUNCA envia: apenas preenche o campo.
   */
  onSendMessage?: (text: string) => Promise<void>;
  centered?: boolean;
}

const MAX_TEXTAREA_HEIGHT = 132; // ~6 linhas de 22px

/**
 * Compositor de mensagens (raio xl 28px, altura mín. 56px, crescimento de 1 a 6 linhas,
 * botão enviar circular 40px e popover de respostas rápidas ao digitar /).
 */
export function MessageComposer({
  quickReplies,
  disabledReason = "Envio não disponível nesta versão",
  onSendMessage,
  centered = false,
}: MessageComposerProps) {
  const [text, setText] = useState("");
  const [trigger, setTrigger] = useState<QuickReplyTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = Boolean(onSendMessage);
  const hasText = Boolean(text.trim());

  const suggestions = useMemo(
    () => (trigger ? filterQuickReplies(quickReplies, trigger.query) : []),
    [quickReplies, trigger],
  );

  const popoverOpen = Boolean(trigger);
  const hasSuggestions = suggestions.length > 0;

  // Auto-ajuste de 1 a 6 linhas sem alça de redimensionar manual.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT, Math.max(24, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [text]);

  const updateTrigger = useCallback((value: string, caret: number) => {
    setTrigger(detectQuickReplyTrigger(value, caret));
    setActiveIndex(0);
  }, []);

  const insertSuggestion = useCallback(
    (reply: QuickReply) => {
      if (!trigger) return;
      const result = applyQuickReply(text, trigger, reply.content);
      setText(result.text);
      setTrigger(null);
      window.requestAnimationFrame(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.focus({ preventScroll: true });
        element.setSelectionRange(result.caret, result.caret);
      });
    },
    [text, trigger],
  );

  const handleSend = async () => {
    const value = text.trim();
    if (!onSendMessage || !value || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await onSendMessage(value);
      setText("");
      setTrigger(null);
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : "Não foi possível confirmar o envio.",
      );
    } finally {
      setSending(false);
    }
  };

  const openSuggestions = () => {
    const separator = text.length > 0 && !/\s$/.test(text) ? " " : "";
    const next = `${text}${separator}/`;
    setText(next);
    setTrigger(detectQuickReplyTrigger(next, next.length));
    setActiveIndex(0);
    window.requestAnimationFrame(() => {
      const element = textareaRef.current;
      if (!element) return;
      element.focus({ preventScroll: true });
      element.setSelectionRange(next.length, next.length);
    });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!popoverOpen) {
      if (event.key === "Escape") setTrigger(null);
      if (event.key === "Enter" && !event.shiftKey && canSend) {
        event.preventDefault();
        void handleSend();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setTrigger(null);
      return;
    }
    if (!hasSuggestions) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      insertSuggestion(suggestions[activeIndex]);
    }
  };

  return (
    <div className="shrink-0 bg-bg px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-6">
      <div className={cn("relative w-full", centered && "mx-auto max-w-[880px]")}>
        {popoverOpen && (
          <div
            role="listbox"
            aria-label="Sugestões de respostas rápidas"
            className="absolute bottom-full left-0 z-30 mb-2 w-full max-w-[560px] overflow-hidden rounded-lg border border-line bg-surface shadow-e2 animate-popover-in"
          >
            {hasSuggestions ? (
              <div className="max-h-[212px] overflow-y-auto p-1.5">
                {suggestions.map((reply, index) => {
                  const active = index === activeIndex;
                  return (
                    <button
                      key={reply.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseDown={(event) => {
                        event.preventDefault();
                        insertSuggestion(reply);
                      }}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={cn(
                        "flex h-10 w-full items-center gap-2.5 rounded-control px-3 text-left transition-colors duration-150",
                        active ? "bg-surface-2 text-ink" : "text-ink-2 hover:bg-surface-2",
                      )}
                    >
                      <Kbd className="shrink-0">/{reply.shortcut}</Kbd>
                      <span className="min-w-0 flex-1 truncate text-body">
                        {reply.content}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-5 text-center">
                <p className="text-body font-medium text-ink-3">
                  Nenhuma resposta encontrada.
                </p>
              </div>
            )}
          </div>
        )}

        <div
          className={cn(
            "flex min-h-[56px] items-end gap-2.5 rounded-xl border border-line-strong bg-surface px-3 py-2",
            "transition-[border-color,box-shadow] duration-150 ease-emphasized",
            "focus-within:border-primary focus-within:shadow-[0_0_0_5px_var(--focus-ring)]",
          )}
        >
          <button
            type="button"
            onClick={openSuggestions}
            title="Respostas rápidas (/)"
            aria-label="Inserir resposta rápida"
            className="mb-1 inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-xs border border-line bg-surface-2 px-2 font-mono text-aux font-semibold text-ink-2 transition-colors hover:border-line-strong hover:text-primary"
          >
            /
          </button>

          <textarea
            ref={textareaRef}
            value={text}
            rows={1}
            maxLength={4096}
            placeholder={
              canSend
                ? "Escreva uma mensagem... use / para respostas rápidas"
                : "Escreva um rascunho... use / para respostas rápidas"
            }
            aria-label={canSend ? "Mensagem" : "Rascunho de mensagem"}
            onChange={(event) => {
              const { value, selectionStart } = event.target;
              setText(value);
              updateTrigger(value, selectionStart);
            }}
            onKeyDown={handleKeyDown}
            onBlur={() => setTrigger(null)}
            className="max-h-[132px] min-h-[24px] flex-1 resize-none bg-transparent py-1.5 text-bubble leading-[22px] text-ink outline-none placeholder:text-ink-3"
          />

          {canSend ? (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={sending || !hasText}
              title={hasText ? "Enviar mensagem" : "Digite uma mensagem para enviar"}
              aria-label="Enviar mensagem"
              className={cn(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-emphasized",
                hasText && !sending
                  ? "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-press"
                  : "cursor-not-allowed bg-surface-2 text-ink-3",
              )}
            >
              {sending ? <Spinner className="h-4 w-4" /> : <SendIcon className="h-4 w-4" />}
            </button>
          ) : (
            <button
              type="button"
              disabled
              title={disabledReason}
              aria-label={disabledReason}
              className="flex h-10 w-10 shrink-0 cursor-not-allowed items-center justify-center rounded-full bg-surface-2 text-ink-3"
            >
              <SendIcon className="h-4 w-4" />
            </button>
          )}
        </div>

        {sendError && (
          <p role="alert" className="mt-1.5 px-2 text-aux font-medium text-danger">
            {sendError}
          </p>
        )}

        <p className="mt-2 hidden flex-wrap items-center gap-1.5 px-2 text-caption text-ink-3 md:flex">
          {canSend ? (
            <>
              <span className="inline-flex items-center gap-1">
                <Kbd>Enter</Kbd> envia
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>Shift+Enter</Kbd> quebra a linha
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>/</Kbd> respostas rápidas
              </span>
            </>
          ) : (
            <>
              <span>Rascunho local</span>
              <span aria-hidden="true">·</span>
              <span>{disabledReason}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>Shift+Enter</Kbd> quebra a linha
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Kbd>/</Kbd> respostas rápidas
              </span>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
