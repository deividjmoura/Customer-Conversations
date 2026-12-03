"use client";

import { useEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { popOverlayLayer, pushOverlayLayer } from "./overlay-layers";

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
 *
 * O Escape é tratado pela pilha global de camadas (overlay-layers): quando o
 * popover está sobre um diálogo, o Escape fecha primeiro o popover — e o
 * evento é consumido, sem vazar para a gaveta/diálogo por baixo.
 * O painel não usa `overflow-hidden` para não cortar listboxes de Select
 * aninhados (ex.: filtros do TopBar); consumidores com listas longas aplicam
 * o próprio `max-h` + `overflow-y-auto`.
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

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      const root = anchorRef?.current ?? localRef.current;
      if (root && !root.contains(target)) {
        onCloseRef.current(false);
      }
    };

    // Suporte a toque (touchstart) além do mouse: sem isso, o primeiro toque
    // fora do popover em telas táteis não fechava o painel.
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });

    const layer = {
      kind: "popover" as const,
      panelRef: localRef,
      onEscape: () => {
        onCloseRef.current(true);
        triggerRef?.current?.focus({ preventScroll: true });
      },
    };
    pushOverlayLayer(layer);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      popOverlayLayer(layer);
    };
  }, [open, anchorRef, triggerRef]);

  if (!open) return null;

  return (
    <div
      ref={localRef}
      className={cn(
        "absolute z-40 rounded-md border border-line bg-surface p-1 shadow-e2 animate-popover-in",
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
