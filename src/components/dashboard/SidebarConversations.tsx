"use client";

import { useCallback, useEffect, useMemo, useState, type UIEvent } from "react";
import { Archive, LayoutGrid } from "lucide-react";
import type { ConversationSummary, ConversationTag } from "@/lib/types";
import type { InboxPresentation } from "@/lib/inbox-presentation";
import { cn } from "@/lib/utils";
import { SearchInput } from "@/components/ui/inputs";
import { IconButton } from "@/components/ui/button";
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

  const pinnedIds = useMemo(() => new Set(props.presentation.pinned), [props.presentation.pinned]);
  const mutedIds = useMemo(() => new Set(props.presentation.muted), [props.presentation.muted]);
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
        </div>
      </header>
      <div className="shrink-0 px-3 pb-2">
        <SearchInput value={search} onChange={setSearch} label="Pesquisar nesta conexão" placeholder="Pesquisar conversas desta conexão" />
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
          <p>{search ? "Nenhuma conversa encontrada nesta conexão" : tab === "groups" ? "Nenhum grupo nesta conexão" : tab === "unread" ? "Nenhuma conversa não lida" : "Nenhuma conversa nesta conexão"}</p>
        </div> : <>
          {renderedConversations.map((conversation) => <ConversationCard key={conversation.id} conversation={conversation} tags={props.tags}
            selected={conversation.id === props.selectedId} onSelect={() => props.onSelect(conversation.id)} onOpenInfo={() => props.onOpenInfo(conversation.id)}
            onArchive={() => props.onArchive(conversation.id)} onMarkUnread={() => props.onMarkUnread(conversation.id)}
            pinned={pinnedIds.has(conversation.id)} muted={mutedIds.has(conversation.id)}
            onTogglePin={() => props.onTogglePreference("pinned", conversation.id)} onToggleMute={() => props.onTogglePreference("muted", conversation.id)} />)}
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
