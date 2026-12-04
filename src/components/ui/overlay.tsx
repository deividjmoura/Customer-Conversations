"use client";

import { useCallback, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "./button";
import { AlertIcon, XIcon } from "./icons";
import {
  FOCUSABLE,
  popOverlayLayer,
  pushOverlayLayer,
  type OverlayLayer,
} from "./overlay-layers";

/**
 * Bloqueio de scroll compartilhado entre diálogos empilhados: o body só volta
 * ao estado original quando o ÚLTIMO diálogo fecha (a contagem de diálogos é
 * independente da pilha de camadas, que também contém popovers).
 */
let openDialogCount = 0;
let bodyOverflowBeforeDialogs: string | null = null;

function useLockedDialog(
  open: boolean,
  onClose: () => void,
  historyAware: boolean,
  skipHistoryBackOnCloseRef?: { current: boolean },
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const historyId = useId();
  const historyEntryActive = useRef(false);
  const previousHistoryEntry = useRef<{ state: unknown; url: string } | null>(null);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement as HTMLElement | null;

    if (historyAware) {
      const currentState =
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {};
      previousHistoryEntry.current = { state: currentState, url: window.location.href };
      window.history.pushState(
        { ...currentState, __ccDialogHistoryId: historyId },
        "",
        window.location.href,
      );
      historyEntryActive.current = true;
    }

    const handlePopState = (event: PopStateEvent) => {
      if (!historyAware || !historyEntryActive.current) return;
      if (event.state?.__ccDialogHistoryId !== historyId) {
        historyEntryActive.current = false;
        onCloseRef.current();
      }
    };
    window.addEventListener("popstate", handlePopState);

    const layer: OverlayLayer = {
      kind: "dialog",
      panelRef,
      onEscape: () => onCloseRef.current(),
    };
    pushOverlayLayer(layer);
    openDialogCount += 1;
    if (openDialogCount === 1) {
      bodyOverflowBeforeDialogs = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }

    const focusTarget =
      panelRef.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panelRef.current;
    focusTarget?.focus({ preventScroll: true });

    return () => {
      window.removeEventListener("popstate", handlePopState);
      if (historyEntryActive.current) {
        historyEntryActive.current = false;
        if (window.history.state?.__ccDialogHistoryId === historyId) {
          if (skipHistoryBackOnCloseRef?.current && previousHistoryEntry.current) {
            // Troca para outro modal: remove a entrada deste diálogo sem emitir
            // um popstate assíncrono que poderia fechar o diálogo recém-aberto.
            window.history.replaceState(
              previousHistoryEntry.current.state,
              "",
              previousHistoryEntry.current.url,
            );
            skipHistoryBackOnCloseRef.current = false;
          } else {
            window.history.back();
          }
        }
      }
      popOverlayLayer(layer);
      openDialogCount -= 1;
      if (openDialogCount === 0) {
        document.body.style.overflow = bodyOverflowBeforeDialogs ?? "";
        bodyOverflowBeforeDialogs = null;
      }
      previousFocus.current?.focus?.({ preventScroll: true });
    };
  }, [open, historyAware, historyId]);

  return panelRef;
}

export type DialogSize =
  | "sm"
  | "confirm"
  | "md"
  | "connections"
  | "lg"
  | "tags"
  | "xl"
  | "quick-replies";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  iconTone?: "primary" | "danger";
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Ações extras no cabeçalho, à esquerda do botão fechar. */
  headerActions?: React.ReactNode;
  size?: DialogSize;
  /** Desabilita fechamento ao clicar no overlay (usado em confirmações). */
  disableOverlayClose?: boolean;
  /** Integra a abertura ao histórico Voltar/Avançar do navegador. */
  historyAware?: boolean;
  /** Remove a entrada atual sem history.back() ao trocar para outro modal. */
  skipHistoryBackOnCloseRef?: { current: boolean };
  className?: string;
}

const SIZES: Record<DialogSize, string> = {
  sm: "sm:max-w-[440px]",
  confirm: "sm:max-w-[440px]",
  md: "sm:max-w-[540px]",
  connections: "sm:max-w-[720px]",
  lg: "sm:max-w-[760px]",
  tags: "sm:max-w-[760px]",
  xl: "sm:max-w-[880px]",
  "quick-replies": "sm:max-w-[880px]",
};

/**
 * Diálogo modal unificado (raio xl 28px, sombra --e3, folha inferior < 768px).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  icon,
  iconTone = "primary",
  children,
  footer,
  headerActions,
  size = "md",
  disableOverlayClose = false,
  historyAware = true,
  skipHistoryBackOnCloseRef,
  className,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useLockedDialog(open, onClose, historyAware, skipHistoryBackOnCloseRef);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 md:items-center md:p-6">
      <div
        className="absolute inset-0 bg-overlay backdrop-blur-[6px]"
        onClick={disableOverlayClose ? undefined : onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-xl border border-line bg-surface shadow-e3 animate-sheet-up",
          "md:max-h-[88dvh] md:rounded-xl md:animate-dialog-in",
          SIZES[size],
          className,
        )}
      >
        {/* Alça decorativa na folha inferior mobile */}
        <div className="flex justify-center pt-2.5 md:hidden" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-line-strong" />
        </div>

        <header className="flex items-start gap-3.5 border-b border-line px-6 py-5 md:px-8">
          {icon && (
            <span
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-md [&_svg]:h-5 [&_svg]:w-5",
                iconTone === "danger"
                  ? "bg-danger-tint text-danger"
                  : "bg-primary-tint text-primary",
              )}
            >
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="font-display text-modal-title font-semibold tracking-tight text-ink"
            >
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1 text-body text-ink-2">
                {description}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            <IconButton label="Fechar" onClick={onClose} size="icon-md" variant="ghost">
              <XIcon className="h-4 w-4" />
            </IconButton>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 md:px-8 md:py-6 [scrollbar-gutter:stable]">
          {children}
        </div>

        {footer && (
          <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface px-6 py-4 md:px-8">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Alias mantido para compatibilidade com chamadas existentes. */
export const Modal = Dialog;

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "default",
  busy,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const handleCancel = useCallback(() => {
    if (!busy) onCancel();
  }, [busy, onCancel]);

  return (
    <Dialog
      open={open}
      onClose={handleCancel}
      disableOverlayClose
      title={title}
      size="confirm"
      iconTone={tone === "danger" ? "danger" : "primary"}
      icon={tone === "danger" ? <AlertIcon /> : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={handleCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger-solid" : "primary"}
            onClick={onConfirm}
            loading={busy}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-body leading-6 text-ink-2">{description}</p>
    </Dialog>
  );
}
