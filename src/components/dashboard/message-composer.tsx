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
import { SendIcon } from "@/components/ui/icons";

interface MessageComposerProps {
  quickReplies: QuickReply[];
}

/**
 * Campo de rascunho com sugestões de respostas rápidas.
 *
 * O produto continua somente leitura: não existe envio. Selecionar uma
 * sugestão apenas preenche o campo (nunca envia) e o botão de enviar fica
 * desabilitado com explicação.
 */
export function MessageComposer({ quickReplies }: MessageComposerProps) {
  const [text, setText] = useState("");
  const [trigger, setTrigger] = useState<QuickReplyTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const suggestions = useMemo(
    () => (trigger ? filterQuickReplies(quickReplies, trigger.query) : []),
    [quickReplies, trigger],
  );

  const open = Boolean(trigger) && suggestions.length > 0;

  const updateTrigger = useCallback((value: string, caret: number) => {
    const next = detectQuickReplyTrigger(value, caret);
    setTrigger(next);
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
        element.focus();
        element.setSelectionRange(result.caret, result.caret);
      });
    },
    [text, trigger],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open) {
      if (event.key === "Escape") setTrigger(null);
      return;
    }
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
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setTrigger(null);
    }
  };

  return (
    <div className="relative border-t border-slate-200 bg-white px-4 py-3">
      {open && (
        <div
          role="listbox"
          aria-label="Sugestões de respostas rápidas"
          className="absolute bottom-full left-4 right-4 z-20 mb-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
        >
          <div className="border-b border-slate-100 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Respostas rápidas
          </div>
          {suggestions.map((reply, index) => (
            <button
              key={reply.id}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => {
                // Keep focus in the textarea so the selection is not lost.
                event.preventDefault();
                insertSuggestion(reply);
              }}
              onMouseEnter={() => setActiveIndex(index)}
              className={cn(
                "flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm",
                index === activeIndex ? "bg-brand-50" : "hover:bg-slate-50",
              )}
            >
              <span className="font-mono text-xs font-semibold text-brand-700">/{reply.shortcut}</span>
              <span className="line-clamp-2 text-xs text-slate-600">{reply.content}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
        <textarea
          ref={textareaRef}
          value={text}
          rows={1}
          placeholder="Escreva um rascunho… digite / para respostas rápidas"
          aria-label="Rascunho de mensagem"
          onChange={(event) => {
            const { value, selectionStart } = event.target;
            setText(value);
            updateTrigger(value, selectionStart);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => setTrigger(null)}
          className="max-h-32 min-h-[24px] flex-1 resize-y bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
        />
        <button
          type="button"
          disabled
          title="O envio de mensagens ainda não está habilitado nesta versão."
          aria-label="Envio indisponível"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300"
        >
          <SendIcon className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">
        Rascunho local · o envio pelo app ainda não está habilitado. Use <span className="font-mono">/</span> para
        inserir uma resposta rápida.
      </p>
    </div>
  );
}
