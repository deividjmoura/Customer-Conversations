"use client";

import Link from "next/link";
import { Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn, getInitials } from "@/lib/utils";
import {
  LayoutGridIcon,
  LogoutIcon,
  MessageSquareIcon,
  SparklesIcon,
  TagIcon,
  UnplugIcon,
} from "@/components/ui/icons";
import { TooltipHint } from "@/components/ui/tooltip";

/**
 * Navegação lateral com dois modos:
 *  - "rail": dock flutuante de ícones (desktop). Sem contêiner, sem painel e
 *    sem coluna colorida — o aside é transparente e os ícones ficam isolados
 *    sobre o canvas. Efeito de magnificação progressiva no hover, inspirado
 *    na Dock do iOS/macOS: o item sob o cursor cresce mais e os vizinhos
 *    decrescem suavemente pela distância (gaussiana). Desligado para
 *    prefers-reduced-motion e ponteiros grosseiros. Item ativo por indicador
 *    discreto (ícone em accent + ponto abaixo), nunca quadrado preenchido.
 *  - "drawer": gaveta mobile com rótulos visíveis (overlay de diálogo; toque
 *    não tem hover, então esconder o texto ali degradaria acessibilidade).
 */

interface NavEntry {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  badge?: number;
  onClick?: () => void;
  href?: string;
}

const RAIL_ITEM_CLASSES =
  "group relative flex h-10 w-10 items-center justify-center rounded-full transition-[background-color,color,transform,filter] duration-200 ease-emphasized will-change-[transform]";

/** Amplitude e alcance da magnificação (natural, sem exagero). */
const MAGNIFY_AMPLITUDE = 0.32;
const MAGNIFY_REACH_PX = 96;
const MAGNIFY_SIGMA = MAGNIFY_REACH_PX / 2.2;

function magnify(distancePx: number): number {
  if (!Number.isFinite(distancePx) || distancePx >= MAGNIFY_REACH_PX) return 1;
  const falloff = Math.exp(-(distancePx * distancePx) / (2 * MAGNIFY_SIGMA * MAGNIFY_SIGMA));
  return 1 + MAGNIFY_AMPLITUDE * falloff;
}

function DockIcon({
  entry,
  scale,
  withTooltip,
  className,
}: {
  entry: NavEntry;
  scale: number;
  withTooltip: boolean;
  className?: string;
}) {
  const active = Boolean(entry.active);
  const icon = (
    <span
      className="[&_svg]:h-[19px] [&_svg]:w-[19px]"
      aria-hidden={withTooltip ? undefined : true}
    >
      {entry.icon}
    </span>
  );
  const badge =
    typeof entry.badge === "number" && entry.badge > 0 ? (
      <span
        className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-danger ring-2 ring-canvas"
        aria-label={`${entry.badge} alertas`}
      />
    ) : null;

  const inner = (
    <>
      {icon}
      {badge}
      {/* Item ativo é indicado apenas pela cor do glifo (accent + brilho
          suave) e por aria-current — sem indicador circular abaixo. */}
    </>
  );

  const classes = cn(
    RAIL_ITEM_CLASSES,
    className,
    active
      ? "text-accent drop-shadow-[0_0_7px_rgb(var(--accent)/0.35)]"
      : "text-ink-subtle hover:bg-ink/[0.04] hover:text-ink",
  );

  if (entry.href) {
    return (
      <Link
        href={entry.href}
        aria-label={entry.label}
        aria-current={active ? "page" : undefined}
        className={cn(
          classes,
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        )}
        style={{ transform: `scale(${scale})` }}
      >
        {inner}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={entry.onClick}
      aria-label={entry.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        classes,
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
      )}
      style={{ transform: `scale(${scale})` }}
    >
      {inner}
    </button>
  );
}

function DockEntry({
  entry,
  scale,
  withTooltip,
}: {
  entry: NavEntry;
  scale: number;
  withTooltip: boolean;
}) {
  const active = Boolean(entry.active);
  const badge =
    typeof entry.badge === "number" && entry.badge > 0 ? (
      entry.badge > 99 ? "99+" : String(entry.badge)
    ) : null;

  if (!withTooltip) {
    const rowClasses = cn(
      "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors duration-150",
      active
        ? "bg-[var(--rail-active-bg)] text-[var(--rail-on-active)] shadow-card"
        : "text-sidebar-ink/90 hover:bg-[var(--rail-drawer-hover-bg)] hover:text-[var(--rail-drawer-ink-strong)]",
    );
    const inner = (
      <>
        <span className="[&_svg]:h-[18px] [&_svg]:w-[18px]" aria-hidden>
          {entry.icon}
        </span>
        <span className="min-w-0 flex-1 truncate text-left">{entry.label}</span>
        {badge && (
          <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-[var(--rail-on-active)]">
            {badge}
          </span>
        )}
      </>
    );
    if (entry.href) {
      return (
        <Link href={entry.href} aria-current={active ? "page" : undefined} className={rowClasses}>
          {inner}
        </Link>
      );
    }
    return (
      <button type="button" onClick={entry.onClick} aria-current={active ? "page" : undefined} className={rowClasses}>
        {inner}
      </button>
    );
  }

  return (
    <TooltipHint label={entry.label} side="right">
      <DockIcon entry={entry} scale={scale} withTooltip />
    </TooltipHint>
  );
}

function useDockMagnification(variant: "rail" | "drawer", count: number) {
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const frameRef = useRef<number | null>(null);
  const [scales, setScales] = useState<number[]>([]);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (variant !== "rail") return;
    const finePointer = window.matchMedia("(pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setEnabled(finePointer.matches && !reducedMotion.matches);
    update();
    finePointer.addEventListener("change", update);
    reducedMotion.addEventListener("change", update);
    return () => {
      finePointer.removeEventListener("change", update);
      reducedMotion.removeEventListener("change", update);
    };
  }, [variant]);

  useEffect(() => {
    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    };
  }, []);

  const handlePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    if (!enabled || frameRef.current !== null) return;
    const cursorY = event.clientY;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const next: number[] = [];
      for (let index = 0; index < count; index += 1) {
        const rect = itemRefs.current[index]?.getBoundingClientRect();
        const distance = rect ? Math.abs(rect.top + rect.height / 2 - cursorY) : Infinity;
        next.push(magnify(distance));
      }
      setScales(next);
    });
  };

  const handlePointerLeave = () => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    setScales([]);
  };

  const setItemRef = (index: number) => (node: HTMLElement | null) => {
    itemRefs.current[index] = node;
  };

  return { handlePointerMove, handlePointerLeave, setItemRef, scaleAt: (index: number) => scales[index] ?? 1 };
}

interface AppSidebarProps {
  mode: "supabase" | "demo";
  isAdmin: boolean;
  userEmail: string | null;
  /** "rail": dock de ícones (desktop). "drawer": gaveta mobile com rótulos. */
  variant?: "rail" | "drawer";
  onOpenConnections: () => void;
  onOpenTags: () => void;
  onOpenQuickReplies: () => void;
  onLogout: () => void;
  boardActive?: boolean;
  onOpenBoard?: () => void;
  onOpenInbox?: () => void;
  onOpenSettings?: () => void;
  connectionAlerts: number;
  className?: string;
}

export function AppSidebar({
  mode,
  isAdmin,
  userEmail,
  variant = "rail",
  onOpenConnections,
  onOpenTags,
  onOpenQuickReplies,
  onLogout, onOpenBoard, onOpenInbox, onOpenSettings, boardActive = true,
  connectionAlerts,
  className,
}: AppSidebarProps) {
  const rail = variant === "rail";

  const entries: NavEntry[] = [
    ...(onOpenInbox ? [{ icon: <MessageSquareIcon />, label: "Conversas", active: !boardActive, onClick: onOpenInbox }] : []),
    { icon: <LayoutGridIcon />, label: "Quadro", active: boardActive, ...(onOpenBoard ? { onClick: onOpenBoard } : { href: "/dashboard" }) },
    ...(onOpenSettings ? [{ icon: <Settings />, label: "Configurações", onClick: onOpenSettings }] : []),
    ...(mode === "supabase" && isAdmin
      ? [{ icon: <UnplugIcon />, label: "Conexões", badge: connectionAlerts, onClick: onOpenConnections }]
      : []),
    ...(mode === "supabase" ? [{ icon: <TagIcon />, label: "Etiquetas", onClick: onOpenTags }] : []),
    ...(mode === "supabase"
      ? [{ icon: <SparklesIcon />, label: "Respostas rápidas", onClick: onOpenQuickReplies }]
      : []),
  ];

  const dock = useDockMagnification(variant, entries.length);

  return (
    <aside
      className={cn(
        "flex h-full shrink-0 flex-col",
        rail
          ? "w-[4.25rem] items-center bg-transparent text-ink-subtle"
          : "bg-sidebar text-sidebar-ink w-[15.5rem]",
        className,
      )}
      aria-label="Navegação principal"
    >
      {/* Marca */}
      <div
        className={cn(
          "flex items-center gap-2.5 pb-4 pt-5",
          rail ? "justify-center px-0" : "px-3",
        )}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--rail-logo-bg)] text-[var(--rail-logo-fg)] shadow-card">
          <MessageSquareIcon className="h-4.5 w-4.5" />
        </span>
        {!rail && (
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold tracking-tight text-[var(--rail-drawer-ink-strong)]">Customer</p>
            <p className="truncate text-[11px] text-sidebar-muted">Conversations</p>
          </div>
        )}
      </div>

      <nav
        aria-label="Áreas de trabalho"
        className={cn("flex flex-col", rail ? "items-center gap-4 pt-2" : "gap-0.5 px-2.5")}
        onPointerMove={rail ? dock.handlePointerMove : undefined}
        onPointerLeave={rail ? dock.handlePointerLeave : undefined}
      >
        {entries.map((entry, index) => (
          <span
            key={entry.label}
            ref={rail ? dock.setItemRef(index) : undefined}
            className={cn(rail && "flex rounded-xl")}
          >
            <DockEntry
              entry={entry}
              scale={dock.scaleAt(index)}
              withTooltip={rail}
            />
          </span>
        ))}
      </nav>

      <div className={cn("mt-auto flex flex-col", rail ? "items-center gap-2 pb-4 pt-6" : "gap-3 px-2.5 pb-4 pt-6")}>
        {!rail && (
          <div className="rounded-xl border border-sidebar-line/70 bg-sidebar-raised/60 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">
              {mode === "demo" ? "Demonstração" : "Sessão"}
            </p>
            <p className="mt-1 truncate text-[11.5px] text-sidebar-ink/90" title={userEmail ?? undefined}>
              {mode === "demo" ? "Dados fictícios" : (userEmail ?? "Sem sessão")}
            </p>
          </div>
        )}

        <div className={cn("flex items-center", rail ? "flex-col gap-2" : "w-full gap-2")}>
          <span
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
              rail ? "bg-[var(--rail-avatar-bg)] text-[var(--rail-avatar-fg)]" : "bg-[var(--rail-drawer-avatar-bg)] text-[var(--rail-drawer-ink-strong)]",
            )}
            title={
              rail
                ? mode === "demo"
                  ? "Demonstração — dados fictícios"
                  : isAdmin
                    ? "Administrador"
                    : "Membro"
                : undefined
            }
          >
            {getInitials(userEmail?.split("@")[0] ?? "CC")}
          </span>
          {!rail && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-medium text-[var(--rail-drawer-ink-strong)]">
                {userEmail?.split("@")[0] ?? "Conta"}
              </p>
              <p className="truncate text-[10.5px] text-sidebar-muted">
                {isAdmin ? "Administrador" : "Membro"}
              </p>
            </div>
          )}
          <TooltipHint label="Sair da conta" side={rail ? "right" : "top"}>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sair da conta"
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-ring",
                rail
                  ? "text-ink-subtle hover:bg-ink/5 hover:text-ink"
                  : "text-sidebar-muted hover:bg-[var(--rail-drawer-avatar-bg)] hover:text-[var(--rail-drawer-ink-strong)]",
              )}
            >
              <LogoutIcon className="h-4 w-4" />
            </button>
          </TooltipHint>
        </div>
      </div>
    </aside>
  );
}
