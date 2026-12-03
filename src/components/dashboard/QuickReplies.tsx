"use client";

import { useMemo, useRef, useState } from "react";
import { Zap } from "lucide-react";
import type { QuickReply } from "@/lib/types";
import { IconButton } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/inputs";
import { Popover } from "@/components/ui/popover";

export interface QuickRepliesProps { replies: QuickReply[]; onInsert: (reply: QuickReply) => void; disabled?: boolean }
/** Uses actual organization templates. Groups are derived from shortcut prefixes, never fabricated templates. */
export function QuickReplies({ replies, onInsert, disabled }: QuickRepliesProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => {
    const result = new Map<string, QuickReply[]>();
    for (const reply of replies.filter((r) => `${r.shortcut} ${r.content}`.toLowerCase().includes(query.toLowerCase()))) {
      const prefix = reply.shortcut.includes(".") ? reply.shortcut.split(".")[0] : "Atalhos";
      result.set(prefix, [...(result.get(prefix) ?? []), reply]);
    }
    return Array.from(result.entries());
  }, [replies, query]);
  return <div ref={anchor} className="mb-1 shrink-0">
    <IconButton ref={trigger} label="Abrir respostas rápidas" disabled={disabled} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Zap className="h-5 w-5" /></IconButton>
    <Popover open={open} onClose={() => setOpen(false)} anchorRef={anchor} triggerRef={trigger} align="left" side="top" role="dialog" aria-label="Respostas rápidas" className="w-[min(320px,calc(100vw-2rem))] p-3">
      <h3 className="mb-3 text-base font-medium text-ink">Respostas rápidas</h3>
      <SearchInput value={query} onChange={setQuery} label="Buscar resposta rápida" placeholder="Buscar atalho" />
      <div className="mt-2 max-h-64 overflow-y-auto overscroll-contain">
        {!groups.length && <p className="px-2 py-5 text-body text-ink-2">{replies.length ? "Nenhuma resposta encontrada." : "Nenhuma resposta cadastrada para esta organização."}</p>}
        {groups.map(([group, items]) => <section key={group} aria-label={group}>
          <h4 className="px-2 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-primary">{group}</h4>
          {items.map((reply) => <button key={reply.id} type="button" className="block w-full rounded-md p-2 text-left hover:bg-surface-2" onClick={() => { onInsert(reply); setOpen(false); }}>
            <span className="block text-body font-medium text-primary">/{reply.shortcut.replace(/^\//, "")}</span>
            <span className="mt-1 line-clamp-2 block text-xs leading-5 text-ink-2">{reply.content}</span>
          </button>)}
        </section>)}
      </div>
      <p className="mt-2 border-t border-line pt-2 text-xs text-ink-3">Selecionar insere no rascunho. Nada é enviado.</p>
    </Popover>
  </div>;
}
