"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { QuickReply } from "@/lib/types";
import {
  applyQuickReply,
  detectQuickReplyTrigger,
  filterQuickReplies,
  type QuickReplyTrigger,
} from "@/lib/quick-replies";
import { cn } from "@/lib/utils";
import { CornerDownLeftIcon, SendIcon, SparklesIcon } from "@/components/ui/icons";
import { Spinner } from "@/components/ui/feedback";

interface MessageComposerProps {
  quickReplies: QuickReply[];
  disabledReason?: string;
  /**
   * Envio real pelo número da conversa (integrado à produção).
   * Quando ausente, o compositor permanece somente rascunho. Selecionar uma
   * resposta rápida NUNCA envia: apenas preenche o campo.
   */
  onSendMessage?: (text: string) => Promise<void>;
}

/**
 * Campo de rascunho com sugestões de respostas rápidas e envio opcional.
 *
 * O fluxo de envio é o mesmo da produção: POST autenticado na rota da conversa,
 * confirmação pelo serviço Baileys e persistência outbound. Selecionar uma
 * sugestão apenas preenche o campo (nunca envia).
 */
export function MessageComposer({
  quickReplies,
  disabledReason = "Envio não disponível nesta versão",
  onSendMessage,
}: MessageComposerProps) {
  const [text, setText] = useState("");
  const [trigger, setTrigger] = useState<QuickReplyTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = Boolean(onSendMessage);

  const suggestions = useMemo(
    () => (trigger ? filterQuickReplies(quickReplies, trigger.query) : []),
    [quickReplies, trigger],
  );

  const popoverOpen = Boolean(trigger);
  const hasSuggestions = suggestions.length > 0;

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
        // preventScroll: o foco programático não pode deslocar os ancestrais
        // overflow-hidden do painel (o browser rola todos os ancestrais
        // scrolláveis para expor o alvo, inclusive a raiz h-[100dvh]).
        element.focus({ preventScroll: true });
        element.setSelectionRange(result.caret, result.caret);
      });
    },
    [text, trigger],
  );

  /** Envio real (produção): POST autenticado; nunca envia resposta rápida sozinha. */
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
      // Mantém o rascunho: falha de confirmação não pode apagar o texto.
      setSendError(error instanceof Error ? error.message : "Não foi possível confirmar o envio.");
    } finally {
      setSending(false);
    }
  };

  /** Botão "/" do compositor: insere a barra e abre as sugestões. */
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
        // Mesmo contrato da produção: Enter envia, Shift+Enter quebra a linha.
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
    <div className="relative shrink-0 border-t border-line bg-surface px-3 pb-3 pt-2.5 sm:px-4">
      {popoverOpen && (
        <div
          role="listbox"
          aria-label="Sugestões de respostas rápidas"
          className="absolute bottom-full left-2 right-2 z-30 mb-2 overflow-hidden rounded-panel border border-line bg-surface shadow-pop animate-slide-up sm:left-4 sm:right-auto sm:w-[26rem]"
        >
          <div className="flex items-center gap-2 border-b border-line bg-raised px-3 py-2">
            <SparklesIcon className="h-3.5 w-3.5 text-accent" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-subtle">
              Respostas rápidas
            </span>
            {trigger?.query && (
              <span className="ml-auto rounded-full bg-surface px-2 py-0.5 font-mono text-[10.5px] text-ink-subtle ring-1 ring-line">
                /{trigger.query}
              </span>
            )}
          </div>

          {hasSuggestions ? (
            <div className="max-h-64 overflow-y-auto p-1">
              {suggestions.map((reply, index) => (
                <button
                  key={reply.id}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseDown={(event) => {
                    // mantém o foco no textarea para preservar o cursor
                    event.preventDefault();
                    insertSuggestion(reply);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn(
                    "flex w-full items-start gap-2.5 rounded-[0.6rem] px-2.5 py-2 text-left transition-colors",
                    index === activeIndex ? "bg-accent-soft" : "hover:bg-raised",
                  )}
                >
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold",
                      index === activeIndex
                        ? "bg-accent text-white"
                        : "bg-raised text-ink-muted ring-1 ring-line",
                    )}
                  >
                    /{reply.shortcut}
                  </span>
                  <span className="line-clamp-2 min-w-0 text-[12.5px] leading-[1.45] text-ink-muted">
                    {reply.content}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="px-4 py-6 text-center">
              <p className="text-[13px] font-medium text-ink">Nenhuma resposta encontrada</p>
              <p className="mt-1 text-xs text-ink-subtle">
                Ajuste o atalho digitado ou cadastre uma nova resposta rápida.
              </p>
            </div>
          )}

          <div className="flex items-center gap-3 border-t border-line bg-raised px-3 py-1.5 text-[10.5px] text-ink-subtle">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-line bg-surface px-1 font-sans">↑</kbd>
              <kbd className="rounded border border-line bg-surface px-1 font-sans">↓</kbd>
              navegar
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-line bg-surface px-1 font-sans">↵</kbd>
              inserir
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-line bg-surface px-1 font-sans">esc</kbd>
              fechar
            </span>
          </div>
        </div>
      )}

      <div
        className={cn(
          "flex items-end gap-2 rounded-panel border border-line bg-raised/70 px-2.5 py-2",
          "transition-[border-color,box-shadow] duration-150",
          "focus-within:border-accent/40 focus-within:bg-surface focus-within:ring-2 focus-within:ring-accent/12",
        )}
      >
        <button
          type="button"
          onClick={openSuggestions}
          title="Inserir resposta rápida (/)"
          aria-label="Inserir resposta rápida"
          className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-surface hover:text-accent"
        >
          <span className="font-mono text-sm font-semibold">/</span>
        </button>

        <textarea
          ref={textareaRef}
          value={text}
          rows={1}
          maxLength={4096}
          placeholder={canSend ? "Escreva uma mensagem… use / para respostas rápidas" : "Escreva um rascunho… use / para respostas rápidas"}
          aria-label={canSend ? "Mensagem" : "Rascunho de mensagem"}
          onChange={(event) => {
            const { value, selectionStart } = event.target;
            setText(value);
            updateTrigger(value, selectionStart);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => setTrigger(null)}
          className="max-h-36 min-h-[26px] flex-1 resize-y bg-transparent py-1 text-[13.5px] leading-relaxed text-ink outline-none placeholder:text-ink-faint"
        />

        {canSend ? (
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={sending || !text.trim()}
            title="Enviar mensagem"
            aria-label="Enviar mensagem"
            className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-white transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-ink/5 disabled:text-ink-faint"
          >
            {sending ? <Spinner className="h-4 w-4" /> : <SendIcon className="h-4 w-4" />}
          </button>
        ) : (
          <button
            type="button"
            disabled
            title={disabledReason}
            aria-label={disabledReason}
            className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-ink/5 text-ink-faint"
          >
            <SendIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {sendError && (
        <p role="alert" className="mt-1.5 px-1 text-[11.5px] font-medium text-danger">
          {sendError}
        </p>
      )}

      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-ink-subtle">
        {canSend ? (
          <>
            <span>Enter envia</span>
            <span aria-hidden>·</span>
            <span>Shift+Enter quebra a linha</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center gap-0.5 rounded border border-line bg-surface px-1 py-0.5 text-[10px] text-ink-subtle">
                /
              </kbd>
              respostas rápidas
            </span>
          </>
        ) : (
          <>
            <span>Rascunho local</span>
            <span aria-hidden>·</span>
            <span>{disabledReason}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center gap-0.5 rounded border border-line bg-surface px-1 py-0.5 text-[10px] text-ink-subtle">
                <CornerDownLeftIcon className="h-2.5 w-2.5" />
              </kbd>
              nova linha
            </span>
          </>
        )}
      </p>
    </div>
  );
}
