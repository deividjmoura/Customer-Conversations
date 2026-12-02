"use client";

import { useEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PopoverProps extends HTMLAttributes<HTMLDivElement> {
  open: boolean;
  onClose: (restoreFocus?: boolean) => void;
  /** Referência externa do contêiner (gatilho + popover) para clique-fora. */
  anchorRef?: React.RefObject<HTMLElement | null>;
  /** Elemento ao qual devolver o foco ao fechar com Escape. */
  triggerRef?: React.RefObject<HTMLElement | null>;
  align?: "left" | "right";
  side?: "bottom" | "top";
  children: ReactNode;
}

/**
 * Superfície flutuante compartilhada por menus, seletores, "+N" do dock,
 * alternador de tema e sugestões de respostas rápidas.
 */
export function Popover({
  open,
  onClose,
  anchorRef,
  triggerRef,
  align = "right",
  side = "bottom",
  className,
  children,
  ...props
}: PopoverProps) {
  const localRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const root = anchorRef?.current ?? localRef.current;
      if (root && !root.contains(target)) {
        onCloseRef.current(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current(true);
        triggerRef?.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, anchorRef, triggerRef]);

  if (!open) return null;

  return (
    <div
      ref={localRef}
      className={cn(
        "absolute z-40 overflow-hidden rounded-md border border-line bg-surface p-1 shadow-e2 animate-popover-in",
        side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
        align === "right" ? "right-0" : "left-0",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
