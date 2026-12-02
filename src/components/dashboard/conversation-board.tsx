"use client";

import type { ConversationTag } from "@/lib/types";
import { type LaneGroup, type LaneId } from "@/lib/design";
import { cn } from "@/lib/utils";
import { ConversationCard } from "./conversation-card";

interface ConversationBoardProps {
  groups: LaneGroup[];
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  mobileLane: LaneId;
  onMobileLaneChange: (lane: LaneId) => void;
}

const LANE_DOT: Record<LaneId, string> = {
  unread: "bg-primary",
  open: "bg-info",
  pending: "bg-warn",
  resolved: "bg-ok",
};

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
}: {
  group: LaneGroup;
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { lane, conversations } = group;

  return (
    <section
      aria-label={lane.title}
      className="flex h-full min-h-0 min-w-[280px] snap-start flex-col overflow-hidden rounded-lg border border-line bg-surface-2 p-2.5"
    >
      <header className="flex items-center justify-between gap-2 px-1.5 py-1.5" title={lane.hint}>
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn("h-2 w-2 shrink-0 rounded-full", LANE_DOT[lane.id])}
            aria-hidden="true"
          />
          <h2 className="truncate text-body font-semibold tracking-tight text-ink">
            {lane.title}
          </h2>
        </div>
        <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-line bg-surface px-2 text-caption font-semibold tabular-nums text-ink-2">
          {conversations.length}
        </span>
      </header>

      <div className="mt-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-0.5 pb-1 [scrollbar-gutter:stable]">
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
  mobileLane,
  onMobileLaneChange,
}: ConversationBoardProps) {
  const activeMobileGroup = groups.find((group) => group.lane.id === mobileLane) ?? groups[0];

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Seletor de coluna em abas segmentadas (< 768px) */}
      <div
        className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line bg-surface px-3 py-2 md:hidden"
        role="tablist"
        aria-label="Colunas do quadro"
      >
        {groups.map(({ lane, conversations }) => {
          const active = lane.id === mobileLane;
          return (
            <button
              key={lane.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onMobileLaneChange(lane.id)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-aux font-medium transition-colors",
                active
                  ? "bg-primary-tint font-semibold text-primary"
                  : "text-ink-2 hover:bg-surface-2 hover:text-ink",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", LANE_DOT[lane.id])} />
              <span>{lane.title}</span>
              <span className="tabular-nums text-caption opacity-80">{conversations.length}</span>
            </button>
          );
        })}
      </div>

      {/* Colunas (tablet e desktop): 4 colunas reais de min 280px com rolagem horizontal suave */}
      <div className="hidden min-h-0 flex-1 grid-flow-col auto-cols-[minmax(280px,1fr)] gap-4 overflow-x-auto snap-x px-4 pb-2 pt-4 md:grid md:px-6 [scrollbar-gutter:stable]">
        {groups.map((group) => (
          <LaneColumn
            key={group.lane.id}
            group={group}
            tags={tags}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        ))}
      </div>

      {/* Coluna ativa (< 768px): uma coluna por vez */}
      {activeMobileGroup && (
        <div className="min-h-0 flex-1 p-3 md:hidden">
          <LaneColumn
            group={activeMobileGroup}
            tags={tags}
            selectedId={selectedId}
            onSelect={onSelect}
          />
        </div>
      )}
    </div>
  );
}
