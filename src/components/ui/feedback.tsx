"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AlertIcon, CircleCheckIcon, InfoIcon, LoaderIcon, XIcon } from "./icons";

export function Spinner({ className }: { className?: string }) {
  return (
    <LoaderIcon
      className={cn("h-4 w-4 animate-spin text-current", className)}
      aria-hidden="true"
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("animate-pulse-soft rounded-md bg-surface-2", className)}
      aria-hidden="true"
    />
  );
}

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2 px-4 py-8" : "gap-3 px-8 py-14",
        className,
      )}
    >
      {icon && (
        <div
          className={cn(
            "flex items-center justify-center text-ink-3",
            compact ? "[&_svg]:h-6 [&_svg]:w-6" : "[&_svg]:h-8 [&_svg]:w-8",
          )}
        >
          {icon}
        </div>
      )}
      <div className="space-y-1">
        <p className="text-body font-semibold text-ink">{title}</p>
        {description && (
          <p className="mx-auto max-w-xs text-aux leading-5 text-ink-3">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export type AlertTone = "success" | "warning" | "danger" | "info";

const ALERT_STYLES: Record<AlertTone, { box: string; icon: ReactNode }> = {
  success: {
    box: "border-ok-border bg-ok-tint text-ok",
    icon: <CircleCheckIcon className="h-5 w-5" />,
  },
  warning: {
    box: "border-warn-border bg-warn-tint text-warn",
    icon: <AlertIcon className="h-5 w-5" />,
  },
  danger: {
    box: "border-danger-border bg-danger-tint text-danger",
    icon: <AlertIcon className="h-5 w-5" />,
  },
  info: {
    box: "border-primary-border bg-primary-tint text-primary",
    icon: <InfoIcon className="h-5 w-5" />,
  },
};

interface AlertProps {
  tone?: AlertTone;
  children: ReactNode;
  title?: string;
  onDismiss?: () => void;
  className?: string;
}

/**
 * Banner contextual com ícone 20px, título 14/600 e corpo 13px.
 */
export function Alert({ tone = "info", children, title, onDismiss, className }: AlertProps) {
  const style = ALERT_STYLES[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      aria-live={tone === "danger" ? "assertive" : "polite"}
      className={cn(
        "flex items-start gap-3 rounded-md border px-4 py-3 text-aux leading-5",
        style.box,
        className,
      )}
    >
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="text-body font-semibold">{title}</p>}
        <div className="[&_a]:underline">{children}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Fechar aviso"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-current transition-opacity hover:opacity-75"
        >
          <XIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** Alias semântico de Banner. */
export const Banner = Alert;

export interface ToastData {
  id: string;
  message: string;
  tone?: "default" | "success" | "danger";
}

export function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastData | null;
  onDismiss: () => void;
}) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!toast) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast || !visible) return null;

  const isError = toast.tone === "danger";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={cn(
        "fixed bottom-4 left-1/2 z-50 flex max-w-[min(92vw,24rem)] -translate-x-1/2 items-center gap-2.5 rounded-md border px-4 py-3 text-body shadow-e2 animate-popover-in md:left-auto md:right-4 md:translate-x-0",
        isError
          ? "border-danger-border bg-danger-tint text-danger"
          : "border-line bg-surface text-ink",
      )}
    >
      {toast.tone === "success" && <CircleCheckIcon className="h-4 w-4 shrink-0 text-ok" />}
      {isError && <AlertIcon className="h-4 w-4 shrink-0 text-danger" />}
      <span className="min-w-0 flex-1 font-medium">{toast.message}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar notificação"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"
      >
        <XIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
