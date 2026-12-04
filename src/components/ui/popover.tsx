"use client";

import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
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

type Position = { top: number; left: number; width?: number; maxHeight: number };

/**
 * Superfície flutuante compartilhada por menus e seletores.
 *
 * O painel é renderizado em um portal no body e posicionado em relação ao
 * gatilho com coordenadas fixed. Isso evita clipping por overflow/scroll,
 * stacking contexts de modais e folhas inferiores em telas pequenas.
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
  const [position, setPosition] = useState<Position | null>(null);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") return;

    const updatePosition = () => {
      const panel = localRef.current;
      const anchor = anchorRef?.current ?? triggerRef?.current;
      if (!panel || !anchor) {
        setPosition({ top: 8, left: 8, maxHeight: Math.max(120, window.innerHeight - 16) });
        return;
      }

      const rect = anchor.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const margin = 8;
      const gap = 6;
      const width = className?.includes("w-full")
        ? rect.width
        : Math.max(panel.getBoundingClientRect().width, panel.scrollWidth);
      const boundedWidth = Math.min(width, viewportWidth - margin * 2);
      const below = Math.max(0, viewportHeight - rect.bottom - margin - gap);
      const above = Math.max(0, rect.top - margin - gap);
      const contentHeight = panel.scrollHeight;
      let placement = side;
      if (side === "bottom" && below < Math.min(contentHeight, 200) && above > below) placement = "top";
      if (side === "top" && above < Math.min(contentHeight, 200) && below > above) placement = "bottom";
      const available = placement === "bottom" ? below : above;
      const maxHeight = Math.max(96, Math.min(contentHeight, available || Math.max(below, above)));
      const renderedHeight = Math.min(contentHeight, maxHeight);
      const desiredLeft = align === "right" ? rect.right - boundedWidth : rect.left;
      const left = Math.max(margin, Math.min(desiredLeft, viewportWidth - boundedWidth - margin));
      const top = placement === "bottom"
        ? Math.min(viewportHeight - margin - renderedHeight, rect.bottom + gap)
        : Math.max(margin, rect.top - renderedHeight - gap);

      setPosition({
        top,
        left,
        ...(className?.includes("w-full") ? { width: boundedWidth } : {}),
        maxHeight,
      });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, anchorRef, triggerRef, align, side, className, children]);

  useEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      const anchor = anchorRef?.current;
      const panel = localRef.current;
      if (anchor && !anchor.contains(target) && panel && !panel.contains(target)) {
        onCloseRef.current(false);
      }
    };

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

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={localRef}
      className={cn(
        "fixed z-[70] rounded-md border border-line bg-surface p-1 shadow-e2 animate-popover-in",
        className,
      )}
      style={{
        ...props.style,
        top: position?.top ?? 8,
        left: position?.left ?? 8,
        ...(position?.width ? { width: position.width } : {}),
        maxHeight: position?.maxHeight ?? "calc(100dvh - 16px)",
        overflowY: "auto",
        visibility: position ? "visible" : "hidden",
      }}
      {...Object.fromEntries(Object.entries(props).filter(([key]) => key !== "style"))}
    >
      {children}
    </div>,
    document.body,
  );
}
