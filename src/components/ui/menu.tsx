"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./button";
import { MoreIcon } from "./icons";
import { Popover } from "./popover";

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

/** Menu de ações acessível sobre o Popover unificado. */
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) {
      const target =
        triggerRef.current ?? containerRef.current?.querySelector<HTMLElement>("button");
      target?.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const timer = window.setTimeout(() => itemRefs.current[0]?.focus({ preventScroll: true }), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = (activeIndex + delta + items.length) % items.length;
      setActiveIndex(next);
      itemRefs.current[next]?.focus({ preventScroll: true });
    }
  };

  if (items.length === 0) return null;

  return (
    <div ref={containerRef} className={cn("relative inline-flex", className)} onKeyDown={handleKeyDown}>
      {trigger ? (
        <span onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-haspopup="menu">
          {trigger}
        </span>
      ) : (
        <IconButton
          label={label}
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-haspopup="menu"
          size="icon-md"
        >
          <MoreIcon />
        </IconButton>
      )}

      <Popover
        open={open}
        onClose={(restore) => close(Boolean(restore))}
        anchorRef={containerRef}
        align={align}
        role="menu"
        aria-label={label}
        className="min-w-48"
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
              "flex min-h-9 w-full items-center gap-2.5 rounded-control px-3 py-1.5 text-left text-body transition-colors duration-150",
              item.tone === "danger"
                ? "text-danger hover:bg-danger-tint"
                : "text-ink hover:bg-surface-2",
              "disabled:cursor-not-allowed disabled:opacity-45",
            )}
          >
            {item.icon && <span className="shrink-0 [&_svg]:h-4 [&_svg]:w-4">{item.icon}</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{item.label}</span>
              {item.description && (
                <span className="mt-0.5 block truncate text-caption text-ink-3">
                  {item.description}
                </span>
              )}
            </span>
          </button>
        ))}
      </Popover>
    </div>
  );
}
