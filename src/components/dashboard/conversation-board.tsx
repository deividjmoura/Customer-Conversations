"use client";

import { useEffect, useState } from "react";
import type { ConversationTag } from "@/lib/types";
import { type LaneGroup, type LaneId } from "@/lib/design";
import { cn } from "@/lib/utils";
import { ConversationCard } from "./conversation-card";

interface ConversationBoardProps {
  groups: LaneGroup[];
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenContactInfo: (id: string) => void;
  onArchive?: (id: string) => void;
  mobileLane: LaneId;
  onMobileLaneChange: (lane: LaneId) => void;
}

const LANE_EMPTY: Record<LaneId, string> = {
  unread: "Nenhuma conversa não lida",
  open: "Nenhuma conversa em aberto",
  pending: "Nenhuma conversa pendente",
  resolved: "Nenhuma conversa concluída",
};

function LaneColumn({
  group,
  tags,
  selectedId,
  onSelect,
  onOpenContactInfo,
  onArchive,
}: {
  group: LaneGroup;
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenContactInfo: (id: string) => void;
  onArchive?: (id: string) => void;
}) {
  const { lane, conversations } = group;

  return (
    <section
      aria-label={lane.title}
      className="flex h-full min-h-0 min-w-[280px] snap-start flex-col overflow-hidden rounded-xl border border-line bg-surface"
    >
      <header
        className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-line px-3"
        title={lane.hint}
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-[13px] font-semibold tracking-tight text-ink">
            {lane.title}
          </h2>
        </div>
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-surface-2 px-1.5 text-[11px] font-semibold tabular-nums text-ink-2">
          {conversations.length}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {conversations.length === 0 ? (
          <div className="flex h-32 items-center justify-center px-4 text-center">
            <p className="text-aux text-ink-3">{LANE_EMPTY[lane.id]}</p>
          </div>
        ) : (
          conversations.map((conversation) => (
            <ConversationCard
              key={conversation.id}
              conversation={conversation}
              tags={tags}
              selected={conversation.id === selectedId}
              onSelect={() => onSelect(conversation.id)}
              onOpenInfo={() => onOpenContactInfo(conversation.id)}
              onArchive={onArchive ? () => onArchive(conversation.id) : undefined}
            />
          ))
        )}
      </div>
    </section>
  );
}

export function ConversationBoard({
  groups,
  tags,
  selectedId,
  onSelect,
  onOpenContactInfo,
  onArchive,
  mobileLane,
  onMobileLaneChange,
}: ConversationBoardProps) {
  const activeMobileGroup = groups.find((group) => group.lane.id === mobileLane) ?? groups[0];

  // Roving tabIndex das abas mobile (< 768px): setas/Home/End movem o foco
  // entre as colunas, que antes só eram alcançáveis por Tab Sequencial.
  const [focusedLane, setFocusedLane] = useState<LaneId>(mobileLane);
  useEffect(() => {
    setFocusedLane(mobileLane);
  }, [mobileLane]);

  const moveLaneFocus = (laneId: LaneId) => {
    setFocusedLane(laneId);
    document.getElementById(`board-tab-${laneId}`)?.focus({ preventScroll: true });
  };

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const laneIds = groups.map((group) => group.lane.id);
    const currentIdx = laneIds.indexOf(focusedLane);
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = laneIds[(currentIdx + delta + laneIds.length) % laneIds.length];
      if (next) moveLaneFocus(next);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      if (laneIds[0]) moveLaneFocus(laneIds[0]);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const last = laneIds[laneIds.length - 1];
      if (last) moveLaneFocus(last);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Seletor de coluna em abas segmentadas (< 768px) */}
      <div
        className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line bg-surface px-3 py-2 md:hidden"
        role="tablist"
        aria-label="Colunas do quadro"
        onKeyDown={handleTabListKeyDown}
      >
        {groups.map(({ lane, conversations }) => {
          const active = lane.id === mobileLane;
          return (
            <button
              key={lane.id}
              id={`board-tab-${lane.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`board-panel-${lane.id}`}
              tabIndex={lane.id === focusedLane ? 0 : -1}
              onFocus={() => setFocusedLane(lane.id)}
              onClick={() => onMobileLaneChange(lane.id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-aux font-medium transition-colors",
                active
                  ? "bg-primary-tint font-semibold text-primary"
                  : "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              <span>{lane.title}</span>
              <span className="tabular-nums text-caption opacity-80">{conversations.length}</span>
            </button>
          );
        })}
      </div>

      {/* Quatro colunas compactas, mantendo as etapas e a navegação atuais. */}
      <div className="hidden min-h-0 flex-1 grid-flow-col auto-cols-[minmax(280px,1fr)] gap-3 overflow-x-auto snap-x px-3 pb-3 pt-3 md:grid md:px-4 [scrollbar-gutter:stable]">
        {groups.map((group) => (
          <LaneColumn
            key={group.lane.id}
            group={group}
            tags={tags}
            selectedId={selectedId}
            onSelect={onSelect}
            onOpenContactInfo={onOpenContactInfo}
            onArchive={onArchive}
          />
        ))}
      </div>

      {/* Coluna ativa (< 768px): uma coluna por vez */}
      {activeMobileGroup && (
        <div
          id={`board-panel-${activeMobileGroup.lane.id}`}
          role="tabpanel"
          aria-labelledby={`board-tab-${activeMobileGroup.lane.id}`}
          tabIndex={0}
          className="min-h-0 flex-1 p-3 md:hidden"
        >
          <LaneColumn
            group={activeMobileGroup}
            tags={tags}
            selectedId={selectedId}
            onSelect={onSelect}
            onOpenContactInfo={onOpenContactInfo}
            onArchive={onArchive}
          />
        </div>
      )}
    </div>
  );
}
