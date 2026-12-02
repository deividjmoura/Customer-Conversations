"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./button";
import { MoreIcon } from "./icons";

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
  /** Linha auxiliar opcional abaixo do rótulo. */
  description?: string;
}

interface DropdownMenuProps {
  items: MenuItem[];
  label?: string;
  align?: "left" | "right";
  trigger?: React.ReactNode;
  className?: string;
}

/** Menu de ações acessível: navegação por teclado, Escape e clique fora. */
export function DropdownMenu({
  items,
  label = "Mais ações",
  align = "right",
  trigger,
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) containerRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const timer = window.setTimeout(() => itemRefs.current[0]?.focus(), 0);

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = (activeIndex + delta + items.length) % items.length;
      setActiveIndex(next);
      itemRefs.current[next]?.focus();
    }
  };

  if (items.length === 0) return null;

  return (
    <div ref={containerRef} className={cn("relative", className)} onKeyDown={handleKeyDown}>
      {trigger ? (
        <span onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-haspopup="menu">
          {trigger}
        </span>
      ) : (
        <IconButton label={label} onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-haspopup="menu">
          <MoreIcon />
        </IconButton>
      )}

      {open && (
        <div
          role="menu"
          aria-label={label}
          className={cn(
            "absolute top-full z-30 mt-1.5 min-w-52 overflow-hidden rounded-card border border-line bg-surface p-1 shadow-pop animate-fade-up",
            align === "right" ? "right-0" : "left-0",
          )}
        >
          {items.map((item, index) => (
            <button
              key={item.label}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => {
                close(false);
                item.onSelect();
              }}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-[0.5rem] px-2.5 py-2 text-left text-[13px] transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35",
                item.tone === "danger" ? "text-danger hover:bg-danger-soft" : "text-ink hover:bg-raised",
                "disabled:pointer-events-none disabled:opacity-40",
              )}
            >
              {item.icon && <span className="mt-0.5 [&_svg]:h-4 [&_svg]:w-4">{item.icon}</span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{item.label}</span>
                {item.description && (
                  <span className="mt-0.5 block truncate text-xs text-ink-subtle">{item.description}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
