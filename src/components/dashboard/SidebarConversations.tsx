"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { Archive, LayoutGrid, Check, X, ListChecks } from "lucide-react";
import type { ConversationSummary, ConversationTag } from "@/lib/types";
import type { InboxPresentation } from "@/lib/inbox-presentation";
import { cn } from "@/lib/utils";
import { SearchInput } from "@/components/ui/inputs";
import { IconButton, Button } from "@/components/ui/button";
import { ConversationCard } from "./conversation-card";

export const INITIAL_SIDEBAR_RENDER_COUNT = 60;
const SIDEBAR_RENDER_INCREMENT = 60;

export interface SidebarConversationsProps {
  conversations: ConversationSummary[];
  tags: ConversationTag[];
  selectedId: string | null;
  search: string;
  onSearchChange: (search: string) => void;
  onSelect: (id: string) => void;
  onOpenInfo: (id: string) => void;
  onArchive: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onMarkReadMany: (ids: string[]) => Promise<{ succeeded: string[]; failed: string[] }>;
  presentation: InboxPresentation;
  onTogglePreference: (kind: "pinned" | "muted", id: string) => void;
  onOpenBoard: () => void;
  archived: boolean;
  onOpenArchived: () => void;
  hiddenOnMobile: boolean;
}
const TABS = [{ id: "all", label: "Tudo" }, { id: "unread", label: "Não lidas" }, { id: "groups", label: "Grupos" }] as const;
type InboxTab = typeof TABS[number]["id"];

/** Presentation only: receives connection-scoped data and delegates all mutations to the shell. */
export function SidebarConversations(props: SidebarConversationsProps) {
  const [tab, setTab] = useState<InboxTab>("all");
  const [search, setSearch] = useState(props.search);
  const [renderLimit, setRenderLimit] = useState(INITIAL_SIDEBAR_RENDER_COUNT);

  useEffect(() => {
    setSearch(props.search);
    setRenderLimit(INITIAL_SIDEBAR_RENDER_COUNT);
  }, [props.search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (search !== props.search) props.onSearchChange(search);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [search, props.search, props.onSearchChange]);

  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const longPressTimer = useRef<number | null>(null);
  const longPressMoved = useRef(false);

  const pinnedIds = useMemo(() => new Set(props.presentation.pinned), [props.presentation.pinned]);
  const mutedIds = useMemo(() => new Set(props.presentation.muted), [props.presentation.muted]);

  const enterSelection = (id?: string) => {
    setSelectionMode(true);
    setSelectedIds(id ? new Set([id]) : new Set());
  };
  const exitSelection = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  };
  const toggleSelection = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const confirmMarkRead = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) {
      exitSelection();
      return;
    }
    const result = await props.onMarkReadMany(ids);
    // Falha parcial: mantém o modo de seleção com apenas as conversas que
    // falharam, para que o usuário possa retificar sem perder a capacidade
    // de corrigir. Só sai do modo quando todas foram marcadas (ou a ação
    // não reporta falhas, e.g. mocks/ações não-supabase).
    if (result?.failed?.length) {
      const failedSet = new Set(result.failed);
      setSelectedIds(new Set([...selectedIds].filter((id) => failedSet.has(id))));
    } else {
      exitSelection();
    }
  };

  // Pressão prolongada (touch) inicia o modo de seleção sem abrir a conversa.
  const startLongPress = (id: string) => {
    longPressMoved.current = false;
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      if (!longPressMoved.current) enterSelection(id);
    }, 450);
  };
  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  const visible = useMemo(
    () =>
      props.conversations
        .filter((c) => (tab === "unread" ? c.unread_count > 0 : tab === "groups" ? c.chat_type === "group" : true))
        .slice()
        .sort(
          (a, b) =>
            Number(pinnedIds.has(b.id)) - Number(pinnedIds.has(a.id)) ||
            (Date.parse(b.last_message_at ?? "") || 0) - (Date.parse(a.last_message_at ?? "") || 0),
        ),
    [props.conversations, pinnedIds, tab],
  );

  const effectiveLimit = useMemo(() => {
    if (!props.selectedId) return renderLimit;
    const selectedIndex = visible.findIndex((item) => item.id === props.selectedId);
    if (selectedIndex < 0) return renderLimit;
    return Math.max(renderLimit, selectedIndex + 1);
  }, [props.selectedId, renderLimit, visible]);

  const renderedConversations = useMemo(
    () => (visible.length > effectiveLimit ? visible.slice(0, effectiveLimit) : visible),
    [visible, effectiveLimit],
  );
  const remainingCount = Math.max(0, visible.length - renderedConversations.length);

  const handleListScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (remainingCount <= 0) return;
      const target = event.currentTarget;
      if (target.scrollHeight - target.scrollTop - target.clientHeight <= 320) {
        setRenderLimit((prev) => Math.min(visible.length, prev + SIDEBAR_RENDER_INCREMENT));
      }
    },
    [remainingCount, visible.length],
  );

  const selectTab = (nextTab: InboxTab) => {
    setTab(nextTab);
    setRenderLimit(INITIAL_SIDEBAR_RENDER_COUNT);
  };

  return (
    <aside aria-label="Caixa de conversas" className={cn("wa-inbox-column min-h-0 min-w-0 flex-col border-r border-line bg-surface", props.hiddenOnMobile ? "hidden md:flex" : "flex")}>
      <header className="flex h-16 shrink-0 items-center justify-between px-4">
        <h2 className="text-[22px] font-semibold tracking-tight">Conversas</h2>
        <div className="flex gap-1">
          {selectionMode ? (
            <>
              <span className="mr-1 self-center text-aux tabular-nums text-ink-2">{selectedIds.size}</span>
              <Button
                size="sm"
                variant="primary"
                disabled={selectedIds.size === 0}
                onClick={confirmMarkRead}
              >
                <Check className="h-4 w-4" />
                Marcar lidas
              </Button>
              <IconButton label="Cancelar seleção" onClick={exitSelection}><X className="h-5 w-5" /></IconButton>
            </>
          ) : (
            <>
              <IconButton label="Selecionar conversas (marcar como lidas em lote)" onClick={() => enterSelection()}><ListChecks className="h-5 w-5" /></IconButton>
              <button
                type="button"
                title={props.archived ? "Voltar à caixa de entrada" : "Arquivadas"}
                aria-label={props.archived ? "Voltar à caixa de entrada" : "Arquivadas"}
                aria-pressed={props.archived}
                onClick={props.onOpenArchived}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden"
              >
                <Archive className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
              <IconButton label="Abrir quadro de atendimento" onClick={props.onOpenBoard}><LayoutGrid className="h-5 w-5" /></IconButton>
            </>
          )}
        </div>
      </header>
      <div className="shrink-0 px-3 pb-2">
        <SearchInput value={search} onChange={setSearch} label="Pesquisar nesta conexão" placeholder="Pesquisar conversas dessa conexão" />
      </div>
      <div role="tablist" aria-label="Filtrar conversas" className="flex shrink-0 gap-2 px-3 pb-3">
        {TABS.map(({ id, label }, index) => <button key={id} id={`inbox-tab-${id}`} type="button" role="tab"
          aria-selected={tab === id} aria-controls="inbox-conversation-list" tabIndex={tab === id ? 0 : -1}
          onClick={() => selectTab(id)} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const target = event.key === "Home" ? TABS[0] : event.key === "End" ? TABS[2] : TABS[(index + (event.key === "ArrowRight" ? 1 : 2)) % 3];
            selectTab(target.id); document.getElementById(`inbox-tab-${target.id}`)?.focus();
          }}
          className={cn("rounded-full px-3 py-1.5 text-[13px] transition-colors", tab === id ? "bg-primary-tint font-medium text-primary" : "bg-surface-2 text-ink-2 hover:text-ink")}>
          {label}
        </button>)}
      </div>
      <div
        id="inbox-conversation-list"
        role="tabpanel"
        aria-labelledby={`inbox-tab-${tab}`}
        onScroll={handleListScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
      >
        {renderedConversations.length === 0 ? <div className="px-6 py-12 text-center text-body text-ink-2">
          <p>{search ? "Nenhuma conversa encontrada nessa conexão" : tab === "groups" ? "Nenhum grupo nessa conexão" : tab === "unread" ? "Nenhuma conversa não lida" : "Nenhuma conversa nessa conexão"}</p>
        </div> : <>
          {renderedConversations.map((conversation) => {
            const isSelected = selectedIds.has(conversation.id);
            return (<ConversationCard key={conversation.id} conversation={conversation} tags={props.tags}
              selected={selectionMode ? isSelected : conversation.id === props.selectedId}
              selectionMode={selectionMode}
              onSelect={() => { if (selectionMode) toggleSelection(conversation.id); else props.onSelect(conversation.id); }}
              onToggleSelect={() => toggleSelection(conversation.id)}
              onOpenInfo={() => { if (!selectionMode) props.onOpenInfo(conversation.id); }}
              onPointerDown={selectionMode ? undefined : (() => startLongPress(conversation.id))}
              onPointerUp={selectionMode ? undefined : cancelLongPress}
              onPointerLeave={selectionMode ? undefined : cancelLongPress}
              onPointerCancel={selectionMode ? undefined : cancelLongPress}
              onArchive={() => props.onArchive(conversation.id)} onMarkUnread={() => props.onMarkUnread(conversation.id)}
              pinned={pinnedIds.has(conversation.id)} muted={mutedIds.has(conversation.id)}
              onTogglePin={() => props.onTogglePreference("pinned", conversation.id)} onToggleMute={() => props.onTogglePreference("muted", conversation.id)} />);
          })}
          {remainingCount > 0 && (
            <div className="border-t border-line px-4 py-3 text-center">
              <button
                type="button"
                onClick={() => setRenderLimit((prev) => Math.min(visible.length, prev + SIDEBAR_RENDER_INCREMENT))}
                className="rounded-control bg-surface-2 px-3 py-1.5 text-aux font-medium text-ink-2 transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {`Mostrar mais conversas (${remainingCount} restantes)`}
              </button>
            </div>
          )}
        </>}
      </div>
    </aside>
  );
}
