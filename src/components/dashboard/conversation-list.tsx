"use client";

import { useMemo, useState } from "react";
import type { ConversationSummary } from "@/lib/types";
import { MESSAGE_TYPE_LABELS } from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { formatListTime, formatRelative } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { SearchInput, Select } from "@/components/ui/inputs";
import { EmptyState } from "@/components/ui/feedback";
import {
  AudioIcon,
  FileIcon,
  ImageIcon,
  InboxIcon,
  PhoneIcon,
  VideoIcon,
} from "@/components/ui/icons";

interface ConversationListProps {
  conversations: ConversationSummary[];
  sellers: { id: string; name: string; avatar_url: string | null }[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function previewText(conv: ConversationSummary): string {
  if (conv.last_message_type && conv.last_message_type !== "text") {
    return MESSAGE_TYPE_LABELS[conv.last_message_type];
  }
  return conv.last_message_content ?? "Sem mensagens";
}

function previewIcon(type: ConversationSummary["last_message_type"]) {
  switch (type) {
    case "image":
      return <ImageIcon className="h-3.5 w-3.5" />;
    case "audio":
      return <AudioIcon className="h-3.5 w-3.5" />;
    case "video":
      return <VideoIcon className="h-3.5 w-3.5" />;
    case "document":
      return <FileIcon className="h-3.5 w-3.5" />;
    default:
      return null;
  }
}

const DATE_FILTERS = [
  { value: "all", label: "Qualquer data" },
  { value: "today", label: "Hoje" },
  { value: "week", label: "Últimos 7 dias" },
  { value: "month", label: "Últimos 30 dias" },
];

export function ConversationList({
  conversations,
  sellers,
  selectedId,
  onSelect,
}: ConversationListProps) {
  const [search, setSearch] = useState("");
  const [connectionFilter, setConnectionFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");

  const connectionOptions = useMemo(
    () => [
      { value: "all", label: "Todos os telefones" },
      ...Array.from(new Set(conversations.map((conversation) => conversation.connection_phone)))
        .sort()
        .map((phone) => ({ value: phone, label: formatPhone(phone) })),
    ],
    [conversations],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    ).getTime();
    const dayMs = 86_400_000;

    return conversations.filter((c) => {
      if (connectionFilter !== "all" && c.connection_phone !== connectionFilter) return false;

      if (dateFilter !== "all") {
        const t = c.last_message_at ? new Date(c.last_message_at).getTime() : 0;
        if (dateFilter === "today" && t < startOfToday) return false;
        if (dateFilter === "week" && t < startOfToday - 6 * dayMs) return false;
        if (dateFilter === "month" && t < startOfToday - 29 * dayMs) return false;
      }

      if (q) {
        const haystack = [
          c.customer_name,
          c.customer_phone,
          c.seller_name,
          c.connection_phone,
          previewText(c),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [conversations, search, connectionFilter, dateFilter]);

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="space-y-3 border-b border-slate-200 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Conversas</h2>
          <Badge variant="neutral">{conversations.length}</Badge>
        </div>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Pesquisar nome, telefone ou mensagem…"
        />
        <div className="grid grid-cols-2 gap-2">
          <Select
            value={connectionFilter}
            onChange={(e) => setConnectionFilter(e.target.value)}
            options={connectionOptions}
          />
          <Select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            options={DATE_FILTERS}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <EmptyState
            icon={<InboxIcon className="h-6 w-6" />}
            title="Nenhuma conversa encontrada"
            description="Ajuste a pesquisa ou os filtros para ver mais resultados."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {filtered.map((c) => {
              const selected = c.id === selectedId;
              const isMedia = c.last_message_type !== "text";
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(c.id)}
                    className={cn(
                      "flex w-full gap-3 px-4 py-3 text-left transition-colors",
                      selected
                        ? "bg-brand-50"
                        : "hover:bg-slate-50",
                    )}
                  >
                    <Avatar
                      name={c.customer_name}
                      src={c.customer_avatar}
                      statusDot={
                        c.connection_status === "connected"
                          ? "online"
                          : "offline"
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {c.customer_name}
                        </span>
                        <span className="shrink-0 text-xs text-slate-400">
                          {formatListTime(c.last_message_at)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-400">
                        <PhoneIcon className="h-3 w-3" />
                        <span className="truncate">
                          {formatPhone(c.customer_phone)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p
                          className={cn(
                            "flex min-w-0 items-center gap-1 truncate text-sm",
                            isMedia ? "text-slate-400" : "text-slate-500",
                          )}
                        >
                          {isMedia && previewIcon(c.last_message_type)}
                          <span className="truncate">{previewText(c)}</span>
                        </p>
                        {c.unread_count > 0 && (
                          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 text-xs font-semibold text-white">
                            {c.unread_count}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        WhatsApp {formatPhone(c.connection_phone)} · {formatRelative(c.last_message_at)}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
