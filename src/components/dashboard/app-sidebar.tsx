"use client";

import Link from "next/link";
import { cn, getInitials } from "@/lib/utils";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  LayoutGridIcon,
  LogoutIcon,
  MessageSquareIcon,
  SparklesIcon,
  TagIcon,
  UnplugIcon,
} from "@/components/ui/icons";
import { TooltipHint } from "@/components/ui/tooltip";

interface SidebarItemProps {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  collapsed?: boolean;
  badge?: number;
  onClick?: () => void;
  href?: string;
}

const ITEM_CLASSES =
  "group relative flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] font-medium transition-colors duration-150";

function SidebarItem({ icon, label, active, collapsed, badge, onClick, href }: SidebarItemProps) {
  const inner = (
    <>
      {active && (
        <span className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent-ring" aria-hidden />
      )}
      <span className="[&_svg]:h-[18px] [&_svg]:w-[18px]">{icon}</span>
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{label}</span>}
      {!collapsed && typeof badge === "number" && badge > 0 && (
        <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {badge}
        </span>
      )}
      {collapsed && badge ? (
        <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" aria-hidden />
      ) : null}
    </>
  );

  const classes = cn(
    ITEM_CLASSES,
    collapsed && "justify-center px-0",
    active
      ? "bg-white/[0.08] text-white"
      : "text-sidebar-muted hover:bg-white/[0.05] hover:text-white",
  );

  if (href) {
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        aria-label={collapsed ? label : undefined}
        title={collapsed ? label : undefined}
        className={classes}
      >
        {inner}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      title={collapsed ? label : undefined}
      className={classes}
    >
      {inner}
    </button>
  );
}

interface AppSidebarProps {
  mode: "supabase" | "demo";
  isAdmin: boolean;
  userEmail: string | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenConnections: () => void;
  onOpenTags: () => void;
  onOpenQuickReplies: () => void;
  onLogout: () => void;
  connectionAlerts: number;
  className?: string;
}

export function AppSidebar({
  mode,
  isAdmin,
  userEmail,
  collapsed,
  onToggleCollapse,
  onOpenConnections,
  onOpenTags,
  onOpenQuickReplies,
  onLogout,
  connectionAlerts,
  className,
}: AppSidebarProps) {
  return (
    <aside
      className={cn(
        "flex h-full shrink-0 flex-col bg-sidebar text-sidebar-ink",
        collapsed ? "w-[4.5rem]" : "w-[15.5rem]",
        "transition-[width] duration-200 ease-emphasized",
        className,
      )}
      aria-label="Navegação principal"
    >
      {/* Marca */}
      <div className={cn("flex items-center gap-2.5 px-3 pb-4 pt-5", collapsed && "justify-center px-0")}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-card">
          <MessageSquareIcon className="h-4.5 w-4.5" />
        </span>
        {!collapsed && (
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold tracking-tight text-white">Customer</p>
            <p className="truncate text-[11px] text-sidebar-muted">Conversations</p>
          </div>
        )}
      </div>

      {!collapsed && (
        <p className="px-4 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-sidebar-muted/80">
          Operação
        </p>
      )}

      <nav className={cn("space-y-0.5 px-2.5", collapsed && "px-2")} aria-label="Áreas de trabalho">
        <SidebarItem
          icon={<LayoutGridIcon />}
          label="Quadro"
          active
          collapsed={collapsed}
          href="/dashboard"
        />
        {mode === "supabase" && isAdmin && (
          <SidebarItem
            icon={<UnplugIcon />}
            label="Conexões"
            collapsed={collapsed}
            badge={connectionAlerts}
            onClick={onOpenConnections}
          />
        )}
        {mode === "supabase" && (
          <SidebarItem
            icon={<TagIcon />}
            label="Etiquetas"
            collapsed={collapsed}
            onClick={onOpenTags}
          />
        )}
        {mode === "supabase" && (
          <SidebarItem
            icon={<SparklesIcon />}
            label="Respostas rápidas"
            collapsed={collapsed}
            onClick={onOpenQuickReplies}
          />
        )}
      </nav>

      <div className="mt-auto space-y-3 px-2.5 pb-4 pt-6">
        {!collapsed && (
          <div className="rounded-xl border border-sidebar-line/70 bg-sidebar-raised/60 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">
              {mode === "demo" ? "Demonstração" : "Sessão"}
            </p>
            <p className="mt-1 truncate text-[11.5px] text-sidebar-ink/90" title={userEmail ?? undefined}>
              {mode === "demo" ? "Dados fictícios" : (userEmail ?? "Sem sessão")}
            </p>
          </div>
        )}

        <div className={cn("flex items-center gap-2", collapsed && "flex-col")}>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-white">
            {getInitials(userEmail?.split("@")[0] ?? "CC")}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-medium text-white">
                {userEmail?.split("@")[0] ?? "Conta"}
              </p>
              <p className="truncate text-[10.5px] text-sidebar-muted">
                {isAdmin ? "Administrador" : "Membro"}
              </p>
            </div>
          )}
          <TooltipHint label="Sair da conta">
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sair da conta"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-white/10 hover:text-white"
            >
              <LogoutIcon className="h-4 w-4" />
            </button>
          </TooltipHint>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
          aria-expanded={!collapsed}
          className={cn(
            "hidden w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] font-medium text-sidebar-muted transition-colors hover:bg-white/5 hover:text-white lg:flex",
            collapsed && "justify-center",
          )}
        >
          {collapsed ? (
            <ChevronRightIcon className="h-4 w-4" />
          ) : (
            <>
              <ChevronLeftIcon className="h-4 w-4" />
              Recolher
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
