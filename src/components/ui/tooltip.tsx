"use client";

import { cn } from "@/lib/utils";

/**
 * Dica visual para ações densas. O rótulo acessível continua no próprio
 * controle (`aria-label`/`title`); aqui é apenas reforço de descoberta.
 */
export function TooltipHint({
  label,
  children,
  side = "top",
  className,
}: {
  label: string;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom";
  className?: string;
}) {
  return (
    <span className={cn("group/tooltip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 hidden whitespace-nowrap rounded-xs bg-sidebar px-2 py-1 text-[11px] font-medium text-sidebar-ink shadow-e2",
          "opacity-0 transition-opacity duration-150 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 sm:block",
          side === "top" && "bottom-full left-1/2 mb-1.5 -translate-x-1/2",
          side === "right" && "left-full top-1/2 ml-2 -translate-y-1/2",
          side === "bottom" && "left-1/2 top-full mt-1.5 -translate-x-1/2",
        )}
      >
        {label}
      </span>
    </span>
  );
}
