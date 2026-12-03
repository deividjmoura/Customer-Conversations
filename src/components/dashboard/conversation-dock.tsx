"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ConversationSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Popover } from "@/components/ui/popover";
import { ChevronDownIcon, LayoutGridIcon, SplitIcon, XIcon } from "@/components/ui/icons";
import { conversationDisplayName } from "./display-name";

interface ConversationDockProps {
  openConversations: ConversationSummary[];
  activeId: string | null;
  boardActive?: boolean;
  secondarySplitId: string | null;
  splitMode: boolean;
  canSplit: boolean;
  onSelectBoard: () => void;
  onSelectConversation: (id: string) => void;
  onCloseConversation: (id: string) => void;
  onToggleSplit: () => void;
}

const APPROX_TAB_WIDTH = 176;
const FIXED_CONTROLS_RESERVE = 260;

/**
 * Faixa horizontal fixa (48px) que concentra a aba "Quadro", todas as conversas
 * abertas, o menu "+N" de excesso e a alternância de modo dividido.
 */
export function ConversationDock({
  openConversations,
  activeId, boardActive,
  secondarySplitId,
  splitMode,
  canSplit,
  onSelectBoard,
  onSelectConversation,
  onCloseConversation,
  onToggleSplit,
}: ConversationDockProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const overflowContainerRef = useRef<HTMLDivElement>(null);
  const overflowTriggerRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const [maxVisible, setMaxVisible] = useState(6);
  const [isMobile, setIsMobile] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [pulsingIds, setPulsingIds] = useState<Record<string, boolean>>({});
  const prevUnreadRef = useRef<Record<string, number>>({});

  // Detecta incremento de mensagens não lidas em abas inativas para pulsar 320ms.
  useEffect(() => {
    const timers: number[] = [];
    for (const conv of openConversations) {
      const prev = prevUnreadRef.current[conv.id];
      if (typeof prev === "number" && conv.unread_count > prev && conv.id !== activeId) {
        setPulsingIds((curr) => ({ ...curr, [conv.id]: true }));
        const timer = window.setTimeout(() => {
          setPulsingIds((curr) => {
            const next = { ...curr };
            delete next[conv.id];
            return next;
          });
        }, 340);
        timers.push(timer);
      }
      prevUnreadRef.current[conv.id] = conv.unread_count;
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [openConversations, activeId]);

  // Calcula quantas abas cabem no desktop sem comprimir nomes; no mobile rola horizontalmente.
  useEffect(() => {
    const element = barRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    const update = () => {
      const viewportMobile = typeof window !== "undefined" && window.innerWidth < 768;
      setIsMobile(viewportMobile);
      if (viewportMobile) {
        setMaxVisible(openConversations.length);
        return;
      }
      const available = Math.max(180, element.clientWidth - FIXED_CONTROLS_RESERVE);
      setMaxVisible(Math.max(1, Math.floor(available / APPROX_TAB_WIDTH)));
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [openConversations.length]);

  // Garante que a aba ativa nunca vá para o menu "+N".
  const { visibleTabs, overflowTabs } = useMemo(() => {
    if (isMobile || openConversations.length <= maxVisible) {
      return { visibleTabs: openConversations, overflowTabs: [] as ConversationSummary[] };
    }
    const slice = openConversations.slice(0, maxVisible);
    const rest = openConversations.slice(maxVisible);
    if (activeId && !slice.some((item) => item.id === activeId)) {
      const activeConv = rest.find((item) => item.id === activeId);
      if (activeConv && slice.length > 0) {
        const displaced = slice[slice.length - 1];
        const nextVisible = [...slice.slice(0, -1), activeConv];
        const nextOverflow = [displaced, ...rest.filter((item) => item.id !== activeId)];
        return { visibleTabs: nextVisible, overflowTabs: nextOverflow };
      }
    }
    return { visibleTabs: slice, overflowTabs: rest };
  }, [openConversations, maxVisible, activeId, isMobile]);

  const totalTabStops = 1 + visibleTabs.length;

  useEffect(() => {
    if (activeId === null) {
      setFocusedIndex(0);
      return;
    }
    const idx = visibleTabs.findIndex((item) => item.id === activeId);
    if (idx >= 0) setFocusedIndex(idx + 1);
  }, [activeId, visibleTabs]);

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = (focusedIndex + delta + totalTabStops) % totalTabStops;
      setFocusedIndex(next);
      tabRefs.current[next]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      setFocusedIndex(0);
      tabRefs.current[0]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const last = totalTabStops - 1;
      setFocusedIndex(last);
      tabRefs.current[last]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === "Delete" && focusedIndex > 0) {
      const target = visibleTabs[focusedIndex - 1];
      if (target) {
        event.preventDefault();
        const fallbackIdx = Math.max(0, focusedIndex - 1);
        onCloseConversation(target.id);
        window.requestAnimationFrame(() => {
          tabRefs.current[fallbackIdx]?.focus({ preventScroll: true });
        });
      }
    }
  };

  const boardSelected = boardActive ?? activeId === null;
  const overflowUnread = overflowTabs.reduce((acc, item) => acc + item.unread_count, 0);

  return (
    <div
      ref={barRef}
      className="relative z-20 flex h-12 shrink-0 items-center gap-2 border-b border-line bg-bg px-3 md:px-6"
    >
      <div
        role="tablist"
        aria-label="Conversas abertas"
        onKeyDown={handleTabListKeyDown}
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1 md:overflow-visible"
      >
        {/* Aba fixa: Quadro */}
        <button
          ref={(node) => {
            tabRefs.current[0] = node;
          }}
          type="button"
          role="tab"
          id="dock-tab-board"
          aria-selected={boardSelected}
          aria-controls="workspace-panel-board"
          tabIndex={focusedIndex === 0 ? 0 : -1}
          onFocus={() => setFocusedIndex(0)}
          onClick={onSelectBoard}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-2 rounded-md border px-3 text-body transition-colors duration-150 ease-emphasized",
            boardSelected
              ? "border-line bg-surface font-semibold text-ink shadow-e1"
              : "border-transparent bg-transparent font-medium text-ink-2 hover:bg-surface-2 hover:text-ink",
          )}
        >
          <LayoutGridIcon className="h-4 w-4 shrink-0" />
          <span>Quadro</span>
        </button>

        {visibleTabs.length > 0 && (
          <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />
        )}

        {visibleTabs.map((conversation, index) => {
          const tabStopIndex = index + 1;
          const isSelected = conversation.id === activeId;
          const isSecondarySplit = splitMode && conversation.id === secondarySplitId;
          const unread = conversation.unread_count;
          const pulsing = Boolean(pulsingIds[conversation.id]);

          return (
            <div
              key={conversation.id}
              className={cn(
                "group/tab relative inline-flex h-9 shrink-0 items-center rounded-md border transition-colors duration-150 ease-emphasized",
                isSelected
                  ? "border-line bg-surface text-ink shadow-e1"
                  : isSecondarySplit
                    ? "border-primary-border bg-primary-tint/60 text-ink"
                    : "border-transparent bg-transparent text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              <button
                ref={(node) => {
                  tabRefs.current[tabStopIndex] = node;
                }}
                type="button"
                role="tab"
                id={`dock-tab-${conversation.id}`}
                aria-selected={isSelected}
                aria-controls={`workspace-panel-chat-${conversation.id}`}
                tabIndex={focusedIndex === tabStopIndex ? 0 : -1}
                onFocus={() => setFocusedIndex(tabStopIndex)}
                onClick={() => onSelectConversation(conversation.id)}
                className={cn(
                  "inline-flex h-full items-center gap-2 rounded-md pl-1.5 pr-7 text-body",
                  isSelected ? "font-semibold" : "font-medium",
                )}
              >
                <Avatar
                  name={conversationDisplayName(conversation)}
                  src={conversation.customer_avatar}
                  size="xs"
                />
                <span className="max-w-[140px] truncate">{conversationDisplayName(conversation)}</span>
                {unread > 0 && (
                  <span
                    className={cn("count-badge", pulsing && "animate-dock-ping")}
                    aria-label={`${unread} não lidas`}
                  >
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </button>

              <button
                type="button"
                tabIndex={-1}
                aria-label={`Fechar conversa com ${conversationDisplayName(conversation)}`}
                title="Fechar conversa"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseConversation(conversation.id);
                }}
                className={cn(
                  "absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-opacity duration-150 hover:bg-surface-2 hover:text-ink",
                  !isSelected && "md:opacity-0 md:group-hover/tab:opacity-100 md:group-focus-within/tab:opacity-100",
                )}
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}

      </div>

      {/* Menu "+N" para abas excedentes */}
      {overflowTabs.length > 0 && (
        <div ref={overflowContainerRef} className="relative shrink-0">
          <button
            ref={overflowTriggerRef}
            type="button"
            aria-label={`Mais ${overflowTabs.length} conversas abertas`}
            aria-haspopup="menu"
            aria-expanded={overflowOpen}
            onClick={() => setOverflowOpen((open) => !open)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-aux font-semibold tabular-nums text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink",
              overflowOpen && "bg-surface-2 text-ink",
            )}
          >
            <span>+{overflowTabs.length}</span>
            {overflowUnread > 0 && (
              <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
            )}
            <ChevronDownIcon className="h-3.5 w-3.5" />
          </button>

          <Popover
            open={overflowOpen}
            onClose={() => setOverflowOpen(false)}
            anchorRef={overflowContainerRef}
            triggerRef={overflowTriggerRef}
            align="right"
            role="menu"
            aria-label="Outras conversas abertas"
            className="w-[min(16rem,calc(100vw-1.5rem))] max-h-80 overflow-y-auto"
          >
            {overflowTabs.map((conversation) => (
              <div
                key={conversation.id}
                className="flex h-9 items-center gap-2 rounded-control px-2 hover:bg-surface-2"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOverflowOpen(false);
                    onSelectConversation(conversation.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-body text-ink"
                >
                  <Avatar
                    name={conversationDisplayName(conversation)}
                    src={conversation.customer_avatar}
                    size="xs"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {conversationDisplayName(conversation)}
                  </span>
                  {conversation.unread_count > 0 && (
                    <span className="count-badge">
                      {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Fechar conversa com ${conversationDisplayName(conversation)}`}
                  role="menuitem"
                  onClick={() => onCloseConversation(conversation.id)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-surface hover:text-ink"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </Popover>
        </div>
      )}

      {/* Modo dividido (visível >= 1100px quando há pelo menos 2 conversas abertas) */}
      {canSplit && (
        <button
          type="button"
          aria-pressed={splitMode}
          onClick={onToggleSplit}
          title={splitMode ? "Sair do modo dividido" : "Dividir em duas conversas"}
          className={cn(
            "hidden h-9 shrink-0 items-center gap-2 rounded-md border px-3 text-aux font-semibold transition-colors duration-150 ease-emphasized min-[1600px]:inline-flex",
            splitMode
              ? "border-primary-border bg-primary-tint text-primary"
              : "border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink",
          )}
        >
          <SplitIcon className="h-4 w-4" />
          <span>Dividir</span>
        </button>
      )}
    </div>
  );
}
