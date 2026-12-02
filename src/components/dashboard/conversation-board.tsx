"use client";

import { useMemo } from "react";
import type { ConversationTag } from "@/lib/types";
import { LANES, type LaneGroup, type LaneId, type LaneTone } from "@/lib/design";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/feedback";
import { InboxIcon } from "@/components/ui/icons";
import { ConversationCard } from "./conversation-card";

interface ConversationBoardProps {
  groups: LaneGroup[];
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Coluna visível no layout de tela estreita. */
  mobileLane: LaneId;
  onMobileLaneChange: (lane: LaneId) => void;
  className?: string;
}

const LANE_ACCENT: Record<LaneTone, string> = {
  accent: "bg-accent",
  neutral: "bg-ink-faint",
  warning: "bg-warning",
  success: "bg-success",
};

const LANE_ACCENT_SOFT: Record<LaneTone, string> = {
  accent: "bg-accent-soft text-accent-strong",
  neutral: "bg-raised text-ink-muted",
  warning: "bg-warning-soft text-warning",
  success: "bg-success-soft text-success",
};

function LaneHeader({
  title,
  hint,
  count,
  tone,
  compact,
}: {
  title: string;
  hint: string;
  count: number;
  tone: LaneTone;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 border-b border-line/80",
        compact ? "px-1 pb-3 pt-1" : "px-3 pb-3 pt-4",
      )}
      title={hint}
    >
      <span className={cn("h-2 w-2 shrink-0 rounded-full", LANE_ACCENT[tone])} aria-hidden />
      <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-tight text-ink">
        {title}
      </h3>
      <span
        className={cn(
          "inline-flex min-w-[1.375rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
          LANE_ACCENT_SOFT[tone],
        )}
      >
        {count}
      </span>
    </div>
  );
}

function LaneList({
  group,
  tags,
  selectedId,
  onSelect,
  compact,
}: {
  group: LaneGroup;
  tags: ConversationTag[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  compact?: boolean;
}) {
  if (group.conversations.length === 0) {
    return (
      <EmptyState
        compact
        className="h-full"
        icon={<InboxIcon />}
        title="Nada por aqui"
        description={group.lane.hint}
      />
    );
  }
  return (
    <div className={cn("space-y-1.5 pb-6", compact ? "pt-3" : "px-2 pt-3")}>
      {group.conversations.map((conversation) => (
        <ConversationCard
          key={conversation.id}
          conversation={conversation}
          tags={tags}
          selected={conversation.id === selectedId}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

/**
 * Quadro de atendimento.
 *
 * Desktop: colunas com rolagem própria. Telas estreitas: seletor de coluna
 * (evita cartões espremidos e rolagem horizontal desnecessária).
 */
export function ConversationBoard({
  groups,
  tags,
  selectedId,
  onSelect,
  mobileLane,
  onMobileLaneChange,
  className,
}: ConversationBoardProps) {
  const activeGroup = useMemo(
    () => groups.find((group) => group.lane.id === mobileLane) ?? groups[0],
    [groups, mobileLane],
  );

  return (
    <section
      aria-label="Quadro de conversas"
      className={cn("flex h-full min-h-0 w-full flex-col bg-canvas", className)}
    >
      {/* Seletor de colunas (somente telas estreitas) */}
      <div className="shrink-0 overflow-x-auto border-b border-line bg-surface/70 px-3 py-2 backdrop-blur lg:hidden">
        <div className="flex w-max items-center gap-1.5" role="group" aria-label="Colunas do quadro">
          {groups.map(({ lane, conversations }) => {
            const active = lane.id === activeGroup?.lane.id;
            return (
              <button
                key={lane.id}
                type="button"
                aria-pressed={active}
                onClick={() => onMobileLaneChange(lane.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "bg-ink text-white"
                    : "text-ink-muted hover:bg-ink/5 hover:text-ink",
                )}
              >
                {lane.title}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums",
                    active ? "bg-white/20 text-white" : "bg-ink/5 text-ink-subtle",
                  )}
                >
                  {conversations.length}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Colunas (tablet e desktop) */}
      <div className="hidden min-h-0 flex-1 overflow-x-auto pb-2 lg:flex">
        {groups.map(({ lane, conversations }, index) => (
          <div
            key={lane.id}
            className={cn(
              "flex h-full w-[19rem] shrink-0 flex-col xl:w-auto xl:min-w-[15.5rem] xl:flex-1",
              index > 0 && "border-l border-line/70",
            )}
          >
            <div className="shrink-0 px-2">
              <LaneHeader
                title={lane.title}
                hint={lane.hint}
                count={conversations.length}
                tone={lane.tone}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
              <LaneList group={{ lane, conversations }} tags={tags} selectedId={selectedId} onSelect={onSelect} />
            </div>
          </div>
        ))}
      </div>

      {/* Coluna ativa (telas estreitas) */}
      <div className="flex min-h-0 flex-1 flex-col px-3 lg:hidden">
        <LaneHeader
          compact
          title={activeGroup?.lane.title ?? LANES[0].title}
          hint={activeGroup?.lane.hint ?? ""}
          count={activeGroup?.conversations.length ?? 0}
          tone={activeGroup?.lane.tone ?? "accent"}
        />
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          {activeGroup && (
            <LaneList
              compact
              group={activeGroup}
              tags={tags}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          )}
        </div>
      </div>
    </section>
  );
}
