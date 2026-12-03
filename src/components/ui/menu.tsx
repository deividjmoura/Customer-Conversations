"use client";

import { cloneElement, isValidElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
  side?: "bottom" | "top" | "auto";
  trigger?: React.ReactNode;
  className?: string;
}

/** Menu de ações acessível sobre o Popover unificado. */
export function DropdownMenu({
  items,
  label = "Mais ações",
  align = "right",
  side = "bottom",
  trigger,
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [autoSide, setAutoSide] = useState<"top" | "bottom">("bottom");
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Only opt-in lists use auto placement; preserve legacy menu positioning elsewhere.
  useLayoutEffect(() => {
    if (!open || side !== "auto" || !containerRef.current) return;
    const trigger = containerRef.current;
    const bounds = trigger.getBoundingClientRect();
    const height = trigger.querySelector('[role="menu"]')?.getBoundingClientRect().height ?? 200;
    let bottom = window.innerHeight;
    let top = 0;
    for (let parent = trigger.parentElement; parent; parent = parent.parentElement) {
      if (/(auto|scroll|hidden)/.test(getComputedStyle(parent).overflowY)) {
        const rect = parent.getBoundingClientRect();
        top = Math.max(top, rect.top); bottom = Math.min(bottom, rect.bottom);
      }
    }
    setAutoSide(bottom - bounds.bottom < height + 8 && bounds.top - top > bottom - bounds.bottom ? "top" : "bottom");
  }, [open, side, items.length]);

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) {
      const target =
        triggerRef.current ?? containerRef.current?.querySelector<HTMLElement>("button");
      target?.focus({ preventScroll: true });
    }
  }, []);

  // Índices navegáveis por teclado (ignora itens desabilitados: .focus() neles
  // falha e o cursor "desaparecia" no menu de exclusão de conexões).
  const enabledIndexes = items
    .map((item, index) => (item.disabled ? -1 : index))
    .filter((index) => index >= 0);

  useEffect(() => {
    if (!open) return;
    const firstEnabled = items.findIndex((item) => !item.disabled);
    const target = firstEnabled >= 0 ? firstEnabled : 0;
    setActiveIndex(target);
    const timer = window.setTimeout(
      () => itemRefs.current[target]?.focus({ preventScroll: true }),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [open]);

  const moveActive = (startIndex: number, step: 1 | -1) => {
    if (enabledIndexes.length === 0) return;
    const position = enabledIndexes.indexOf(startIndex);
    const nextPosition =
      position === -1
        ? step === 1
          ? 0
          : enabledIndexes.length - 1
        : (position + step + enabledIndexes.length) % enabledIndexes.length;
    const next = enabledIndexes[nextPosition];
    setActiveIndex(next);
    itemRefs.current[next]?.focus({ preventScroll: true });
  };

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
      moveActive(activeIndex, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      const first = enabledIndexes[0];
      if (typeof first === "number") {
        setActiveIndex(first);
        itemRefs.current[first]?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const last = enabledIndexes[enabledIndexes.length - 1];
      if (typeof last === "number") {
        setActiveIndex(last);
        itemRefs.current[last]?.focus({ preventScroll: true });
      }
    }
  };

  if (items.length === 0) return null;

  const toggle = () => setOpen((value) => !value);

  return (
    <div ref={containerRef} className={cn("relative inline-flex", className)} onKeyDown={handleKeyDown}>
      {trigger && isValidElement(trigger) ? (
        // Gatilho customizado recebe o estado ARIA e o clique diretamente
        // (antes ficavam em um <span> inválido para aria-haspopup/expanded),
        // preservando o onClick original dele.
        cloneElement(
          trigger as React.ReactElement<{
            onClick?: React.MouseEventHandler<HTMLElement>;
            [key: string]: unknown;
          }>,
          {
            onClick: (event: React.MouseEvent<HTMLElement>) => {
              const original = (trigger.props as { onClick?: React.MouseEventHandler<HTMLElement> })
                .onClick;
              original?.(event);
              toggle();
            },
            "aria-expanded": open,
            "aria-haspopup": "menu" as const,
          },
        )
      ) : (
        <IconButton
          ref={triggerRef}
          label={label}
          onClick={toggle}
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
        side={side === "auto" ? autoSide : side}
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
