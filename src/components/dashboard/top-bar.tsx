"use client";

import { useEffect, useRef, useState } from "react";
import type { ConversationSummary, ConversationTag } from "@/lib/types";
import type { BoardSummary, DateWindow } from "@/lib/design";
import { countActiveFilters, type ConversationFilters } from "@/lib/design";
import { prettyPhone } from "@/lib/design";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/button";
import { SearchInput, Select } from "@/components/ui/inputs";
import {
  CheckIcon,
  FilterIcon,
  MenuIcon,
  PlusIcon,
  SearchIcon,
  UnplugIcon,
  XIcon,
} from "@/components/ui/icons";
import { TagChip } from "./tag-chips";

interface TopBarProps {
  summary: BoardSummary;
  filters: ConversationFilters;
  onFiltersChange: (next: ConversationFilters) => void;
  sellers: { id: string; name: string }[];
  /** Telefones das conexões com conversas (filtro multi-conta da produção). */
  connectionPhones: string[];
  tags: ConversationTag[];
  isAdmin: boolean;
  mode: "supabase" | "demo";
  connectionAlerts: number;
  onOpenMobileNav: () => void;
  onOpenPairing: () => void;
  onOpenConnections: () => void;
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
  filters,
  onFiltersChange,
  sellers,
  connectionPhones,
  tags,
  isAdmin,
  mode,
  connectionAlerts,
  onOpenMobileNav,
  onOpenPairing,
  onOpenConnections,
  onClearFilters,
}: TopBarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const activeCount = countActiveFilters(filters);

  useEffect(() => {
    if (!filtersOpen) return;
    const onClick = (event: MouseEvent) => {
      if (!filterRef.current?.contains(event.target as Node)) setFiltersOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [filtersOpen]);

  const sellerOptions = [
    { value: "all", label: "Todos os vendedores" },
    ...sellers.map((seller) => ({ value: seller.id, label: seller.name })),
  ];

  // Funcionalidade de produção: filtrar a lista pelo número WhatsApp
  // (multi-contas). Mantida no redesign junto com os filtros existentes.
  const connectionOptions = [
    { value: "all", label: "Todos os telefones" },
    ...connectionPhones.map((phone) => ({ value: phone, label: prettyPhone(phone) })),
  ];

  return (
    <header className="relative z-50 shrink-0 border-b border-line bg-surface/95 backdrop-blur">
      <div className="flex h-14 items-center gap-2 px-3 sm:h-16 sm:gap-3 sm:px-5">
        <IconButton label="Abrir menu" onClick={onOpenMobileNav} className="lg:hidden">
          <MenuIcon />
        </IconButton>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-ink sm:text-base">
              Atendimento
            </h1>
            <span className="hidden items-center gap-1.5 text-[11.5px] text-ink-subtle sm:inline-flex">
              <span className="h-1 w-1 rounded-full bg-ink-faint" aria-hidden />
              {summary.total} conversas
              {summary.unreadMessages > 0 && (
                <>
                  <span aria-hidden>·</span>
                  <span className="font-medium text-accent-strong">
                    {summary.unreadMessages} não lidas
                  </span>
                </>
              )}
            </span>
          </div>
          <p className="truncate text-[11.5px] text-ink-subtle sm:hidden">
            {summary.unreadMessages > 0
              ? `${summary.unreadMessages} mensagens não lidas`
              : "Tudo em dia por aqui"}
          </p>
        </div>

        {/* Busca (desktop) */}
        <SearchInput
          value={filters.search}
          onChange={(search) => onFiltersChange({ ...filters, search })}
          placeholder="Buscar conversas"
          className="hidden w-48 md:block xl:w-64"
        />

        <IconButton
          label="Buscar"
          onClick={() => setSearchOpen((open) => !open)}
          className="md:hidden"
          variant={searchOpen ? "soft" : "ghost"}
        >
          <SearchIcon />
        </IconButton>

        {/* Filtros */}
        <div className="relative" ref={filterRef}>
          <Button
            variant={activeCount > 0 ? "soft" : "secondary"}
            size="sm"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-expanded={filtersOpen}
            className="h-9 gap-1.5"
          >
            <FilterIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Filtros</span>
            {activeCount > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">
                {activeCount}
              </span>
            )}
          </Button>

          {filtersOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-[19rem] rounded-panel border border-line bg-surface p-3 shadow-pop animate-fade-up">
              <div className="flex items-center justify-between">
                <p className="text-[12px] font-semibold text-ink">Filtrar quadro</p>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  aria-label="Fechar filtros"
                  className="rounded-full p-1 text-ink-subtle hover:bg-ink/5 hover:text-ink"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-3 space-y-2.5">
                <div>
                  <p className="eyebrow mb-1">Número WhatsApp</p>
                  <Select
                    label="Filtrar por número de conexão"
                    value={filters.connectionPhone}
                    onChange={(event) =>
                      onFiltersChange({ ...filters, connectionPhone: event.target.value })
                    }
                    options={connectionOptions}
                    className="w-full"
                  />
                </div>
                <div>
                  <p className="eyebrow mb-1">Vendedor</p>
                  <Select
                    label="Filtrar por vendedor"
                    value={filters.sellerId}
                    onChange={(event) =>
                      onFiltersChange({ ...filters, sellerId: event.target.value })
                    }
                    options={sellerOptions}
                    className="w-full"
                  />
                </div>
                <div>
                  <p className="eyebrow mb-1">Última atividade</p>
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
                  <div>
                    <p className="eyebrow mb-1.5">Etiqueta</p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => onFiltersChange({ ...filters, tagId: null })}
                        className={cn("chip h-7 rounded-full", !filters.tagId && "chip-active")}
                        aria-pressed={!filters.tagId}
                      >
                        {!filters.tagId && <CheckIcon className="h-3 w-3" />}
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
                            "h-7 rounded-full transition-transform hover:-translate-y-px",
                            filters.tagId === tag.id && "ring-2 ring-accent/40 ring-offset-1",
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

              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="text-[12px] font-medium text-ink-subtle transition-colors hover:text-ink"
                >
                  Limpar filtros
                </button>
                <Button size="sm" onClick={() => setFiltersOpen(false)}>
                  Aplicar
                </Button>
              </div>
            </div>
          )}
        </div>

        {mode === "supabase" && isAdmin && (
          <>
            <Button variant="secondary" size="sm" onClick={onOpenConnections} className="hidden h-9 sm:inline-flex">
              <UnplugIcon className="h-4 w-4" />
              <span className="hidden xl:inline">Conexões</span>
              {connectionAlerts > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
                  {connectionAlerts}
                </span>
              )}
            </Button>
            <Button size="sm" onClick={onOpenPairing} className="h-9">
              <PlusIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Conectar</span>
            </Button>
          </>
        )}
      </div>

      {/* Busca (mobile) */}
      {searchOpen && (
        <div className="border-t border-line px-3 py-2 md:hidden">
          <SearchInput
            value={filters.search}
            onChange={(search) => onFiltersChange({ ...filters, search })}
            placeholder="Buscar conversa, pessoa ou telefone"
          />
        </div>
      )}

      {/* Filtros ativos */}
      {activeCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line/70 px-3 py-2 sm:px-5">
          <span className="text-[11px] font-medium text-ink-subtle">Filtros ativos:</span>
          {filters.search.trim() && (
            <button
              type="button"
              className="chip h-6 gap-1"
              onClick={() => onFiltersChange({ ...filters, search: "" })}
            >
              “{filters.search.trim()}”
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.connectionPhone !== "all" && (
            <button
              type="button"
              className="chip h-6 gap-1"
              onClick={() => onFiltersChange({ ...filters, connectionPhone: "all" })}
            >
              WhatsApp {prettyPhone(filters.connectionPhone)}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.sellerId !== "all" && (
            <button
              type="button"
              className="chip h-6 gap-1"
              onClick={() => onFiltersChange({ ...filters, sellerId: "all" })}
            >
              {sellers.find((seller) => seller.id === filters.sellerId)?.name ?? "Vendedor"}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.date !== "all" && (
            <button
              type="button"
              className="chip h-6 gap-1"
              onClick={() => onFiltersChange({ ...filters, date: "all" })}
            >
              {DATE_LABELS[filters.date]}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          {filters.tagId && (
            <button
              type="button"
              className="chip chip-active h-6 gap-1"
              onClick={() => onFiltersChange({ ...filters, tagId: null })}
            >
              {tags.find((tag) => tag.id === filters.tagId)?.name ?? "Etiqueta"}
              <XIcon className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onClearFilters}
            className="ml-1 text-[11px] font-medium text-accent transition-colors hover:text-accent-strong"
          >
            Limpar
          </button>
        </div>
      )}
    </header>
  );
}
