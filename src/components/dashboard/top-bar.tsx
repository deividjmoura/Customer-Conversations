"use client";

import { Archive, Settings } from "lucide-react";
import { useRef, useState } from "react";
import type { ConversationTag, ConnectionOverview } from "@/lib/types";
import type { PhoneScope } from "@/lib/phone-scope";
import type { BoardSummary, DateWindow } from "@/lib/design";
import { countActiveFilters, prettyPhone, type ConversationFilters } from "@/lib/design";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/button";
import { SearchInput, Select } from "@/components/ui/inputs";
import { Popover } from "@/components/ui/popover";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import type {
  BrowserNotificationPermission,
  NotificationPreferences,
} from "@/lib/notifications";
import {
  CheckIcon,
  FilterIcon,
  MenuIcon,
  SearchIcon,
  XIcon,
} from "@/components/ui/icons";
import { NotificationCenter } from "./notification-center";
import { TagChip } from "./tag-chips";

// Seletor por escopo de conexões: um telefone, vários ou todos.
interface TopBarProps {
  summary: BoardSummary;
  showSearch?: boolean;
  onOpenSettings?: () => void;
  filters: ConversationFilters;
  onFiltersChange: (next: ConversationFilters) => void;
  sellers: { id: string; name: string }[];
  /** Registered connections, including accounts with no conversations. */
  connections: ConnectionOverview[];
  connectionId: string | null;
  phoneScope: PhoneScope;
  onPhoneScopeChange: (scope: PhoneScope) => void;
  archived: boolean;
  onArchivedChange: (archived: boolean) => void;
  tags: ConversationTag[];
  mode?: "supabase" | "demo";
  notificationPreferences: NotificationPreferences;
  notificationPermission: BrowserNotificationPermission;
  onNotificationPreferencesChange: (next: NotificationPreferences) => void;
  onRequestNotificationPermission: () => Promise<BrowserNotificationPermission>;
  onTestNotification: () => void;
  onOpenMobileNav: () => void;
  onClearFilters: () => void;
}

const DATE_OPTIONS: { value: DateWindow; label: string }[] = [
  { value: "all", label: "Qualquer data" },
  { value: "today", label: "Hoje" },
  { value: "week", label: "Últimos 7 dias" },
  { value: "month", label: "Últimos 30 dias" },
];

const DATE_LABELS: Record<DateWindow, string> = {
  all: "Qualquer data",
  today: "Hoje",
  week: "Últimos 7 dias",
  month: "Últimos 30 dias",
};

export function TopBar({
  summary,
  showSearch = true, onOpenSettings,
  filters,
  onFiltersChange,
  sellers,
  connections,
  connectionId,
  phoneScope,
  onPhoneScopeChange,
  archived,
  onArchivedChange,
  tags,
  mode,
  notificationPreferences,
  notificationPermission,
  onNotificationPreferencesChange,
  onRequestNotificationPermission,
  onTestNotification,
  onOpenMobileNav,
  onClearFilters,
}: TopBarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const filterContainerRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  const activeCount = countActiveFilters(filters);

  // Funcionalidade de produção preservada: opções de vendedores mantidas no modelo.
  void sellers;

  return (
    <header className="relative z-30 shrink-0 border-b border-line bg-surface">
      <div className="flex h-14 min-w-0 items-center gap-1 px-2 md:gap-2 md:px-4">
        <IconButton
          label="Abrir menu"
          onClick={onOpenMobileNav}
          size="icon"
          className="lg:hidden"
        >
          <MenuIcon className="h-5 w-5" />
        </IconButton>

        <div className="flex min-w-0 flex-1 items-center gap-3">
          <h1 className="sr-only xl:not-sr-only xl:text-base xl:font-medium xl:text-ink">Atendimento</h1>
          <details className="relative min-w-0 flex-1 sm:max-w-[300px]">
            <summary aria-label="Filtrar por telefones WhatsApp" className="flex h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 text-body text-ink hover:bg-surface-2">
              <span className="min-w-0 truncate">{phoneScope.mode === "all" ? "Todos os telefones" : phoneScope.connectionIds.length > 1 ? phoneScope.connectionIds.length + " telefones selecionados" : (() => { const selected = connections.find((item) => item.id === (phoneScope.connectionIds[0] ?? connectionId)); return selected ? `${selected.display_name || selected.seller_name || "WhatsApp"} · ${prettyPhone(selected.phone_number)}` : "Selecione telefones"; })()}</span>
              <span aria-hidden="true" className="text-ink-3">▾</span>
            </summary>
            <div className="absolute left-0 top-full z-50 mt-1 max-h-80 w-[min(88vw,320px)] overflow-y-auto rounded-lg border border-line bg-surface p-2 shadow-e3">
              <button type="button" onClick={() => onPhoneScopeChange({ mode: "all", connectionIds: [] })} className={cn("w-full rounded-md px-3 py-2 text-left text-sm hover:bg-surface-2", phoneScope.mode === "all" && "bg-primary-tint text-primary")}>Todos os telefones</button>
              <div className="my-1 border-t border-line" />
              {connections.map((connection, index) => {
                const checked = phoneScope.mode !== "all" && phoneScope.connectionIds.includes(connection.id);
                return <label key={connection.id} className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-surface-2">
                  <input type="checkbox" data-connection-id={connection.id} checked={checked} onChange={(event) => {
                    const next = event.target.checked ? [...(phoneScope.mode === "all" ? [] : phoneScope.connectionIds), connection.id] : phoneScope.connectionIds.filter((id) => id !== connection.id);
                    if (next.length) onPhoneScopeChange({ mode: next.length === 1 ? "single" : "multiple", connectionIds: next });
                  }} />
                  <span className="min-w-0 flex-1 truncate">{connection.display_name || connection.seller_name || "WhatsApp " + (index + 1)} · {prettyPhone(connection.phone_number)}</span>
                  <span className={cn("h-2 w-2 rounded-full", connection.connection_status === "connected" ? "bg-success" : "bg-ink-3")} />
                </label>;
              })}
            </div>
          </details>
          <div className="hidden min-w-0 text-xs text-ink-2 lg:block">
            <span className="whitespace-nowrap tabular-nums">{summary.total} {summary.total === 1 ? "conversa" : "conversas"}</span>
            {summary.unreadMessages > 0 && <span className="ml-2 whitespace-nowrap font-medium text-primary">{summary.unreadMessages} não lidas</span>}
          </div>
          {mode === "demo" && <span className="hidden text-xs text-ink-3 sm:inline">Demonstração</span>}
        </div>
        <button type="button" title={archived ? "Voltar à caixa de entrada" : "Arquivadas"} aria-label={archived ? "Voltar à caixa de entrada" : "Arquivadas"} aria-pressed={archived} onClick={() => onArchivedChange(!archived)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-surface-2">
          <Archive className="h-[18px] w-[18px]" />
        </button>

        <p className="sr-only lg:hidden">{summary.total} conversas · {summary.unreadMessages} não lidas</p>
        {/* Busca (desktop: largura 320px) */}
        {showSearch && <SearchInput
          value={filters.search}
          onChange={(search) => onFiltersChange({ ...filters, search })}
          placeholder="Buscar conversas"
          label="Buscar conversas"
          className="hidden w-48 xl:block"
        />}

        {showSearch && <IconButton
          label="Buscar conversas"
          onClick={() => setSearchOpen((open) => !open)}
          size="icon"
          className="md:hidden"
          variant={searchOpen ? "tint" : "ghost"}
        >
          <SearchIcon className="h-5 w-5" />
        </IconButton>}

        {/* Notificações estilo WhatsApp Web (ativar / desativar) */}
        <NotificationCenter
          preferences={notificationPreferences}
          permission={notificationPermission}
          onChange={onNotificationPreferencesChange}
          onRequestPermission={onRequestNotificationPermission}
          onTestNotification={onTestNotification}
        />

        {/* Alternador de tema (Sistema / Claro / Escuro) */}
        <div className="hidden md:block"><ThemeToggle /></div>
        {onOpenSettings && <IconButton label="Configurações" className="hidden lg:inline-flex" onClick={onOpenSettings}><Settings className="h-5 w-5" /></IconButton>}

        {/* Filtros */}
        <div className="relative" ref={filterContainerRef}>
          <button
            ref={filterTriggerRef}
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            aria-haspopup="dialog"
            className={cn(
              "inline-flex h-10 items-center justify-center gap-2 rounded-md px-3.5 text-body font-semibold transition-colors duration-150 ease-emphasized",
              activeCount > 0
                ? "bg-primary-tint text-primary"
                : "border border-line-strong bg-surface text-ink hover:bg-surface-2",
            )}
          >
            <FilterIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Filtros</span>
            {activeCount > 0 && (
              <span className="count-badge">
                {activeCount}
              </span>
            )}
          </button>

          <Popover
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            anchorRef={filterContainerRef}
            triggerRef={filterTriggerRef}
            align="right"
            role="dialog"
            aria-label="Filtrar quadro"
            className="w-[20rem] p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-body font-semibold text-ink">Filtrar quadro</p>
              <IconButton
                label="Fechar filtros"
                onClick={() => setFiltersOpen(false)}
                size="icon-sm"
              >
                <XIcon className="h-4 w-4" />
              </IconButton>
            </div>

            <div className="mt-4 space-y-4">
              <div className="space-y-1.5">
                <p className="text-body font-semibold text-ink">Última atividade</p>
                <Select
                  label="Filtrar por data"
                  value={filters.date}
                  onChange={(event) =>
                    onFiltersChange({ ...filters, date: event.target.value as DateWindow })
                  }
                  options={DATE_OPTIONS}
                  className="w-full"
                />
              </div>

              {tags.length > 0 && (
                <div className="space-y-2">
                  <p className="text-body font-semibold text-ink">Etiqueta</p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => onFiltersChange({ ...filters, tagId: null })}
                      className={cn("chip", !filters.tagId && "chip-active")}
                      aria-pressed={!filters.tagId}
                    >
                      {!filters.tagId && <CheckIcon className="h-3.5 w-3.5" />}
                      Todas
                    </button>
                    {tags.map((tag) => (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() =>
                          onFiltersChange({
                            ...filters,
                            tagId: filters.tagId === tag.id ? null : tag.id,
                          })
                        }
                        className={cn(
                          "rounded-full",
                          filters.tagId === tag.id && "ring-2 ring-primary ring-offset-1 ring-offset-surface",
                        )}
                        aria-pressed={filters.tagId === tag.id}
                      >
                        <TagChip tag={tag} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
              <Button variant="ghost" size="sm" onClick={onClearFilters}>
                Limpar filtros
              </Button>
              <Button variant="primary" size="sm" onClick={() => setFiltersOpen(false)}>
                Aplicar
              </Button>
            </div>
          </Popover>
        </div>
      </div>

      {/* Busca expansível (< 768px) */}
      {searchOpen && (
        <div className="border-t border-line px-3 py-2.5 md:hidden">
          <SearchInput
            value={filters.search}
            onChange={(search) => onFiltersChange({ ...filters, search })}
            placeholder="Buscar conversa, pessoa ou telefone"
            label="Buscar conversas"
          />
        </div>
      )}

      {/* Filtros ativos */}
      {activeCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 md:px-6">
          <span className="text-caption font-medium text-ink-3">Filtros ativos:</span>
          {filters.search.trim() && (
            <button
              type="button"
              className="chip"
              onClick={() => onFiltersChange({ ...filters, search: "" })}
            >
              “{filters.search.trim()}”
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.sellerId !== "all" && (
            <button
              type="button"
              className="chip"
              onClick={() => onFiltersChange({ ...filters, sellerId: "all" })}
            >
              {sellers.find((seller) => seller.id === filters.sellerId)?.name ?? "Vendedor"}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.date !== "all" && (
            <button
              type="button"
              className="chip"
              onClick={() => onFiltersChange({ ...filters, date: "all" })}
            >
              {DATE_LABELS[filters.date]}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.tagId && (
            <button
              type="button"
              className="chip chip-active"
              onClick={() => onFiltersChange({ ...filters, tagId: null })}
            >
              {tags.find((tag) => tag.id === filters.tagId)?.name ?? "Etiqueta"}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onClearFilters}
            className="ml-1 text-caption font-semibold text-primary hover:underline"
          >
            Limpar
          </button>
        </div>
      )}
    </header>
  );
}
