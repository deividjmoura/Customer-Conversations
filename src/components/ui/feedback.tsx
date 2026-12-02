import { cn } from "@/lib/utils";
import { AlertIcon, CircleCheckIcon, InfoIcon, LoaderIcon, XIcon } from "./icons";
import type { ReactNode } from "react";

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
      className={cn("animate-pulse-soft rounded-card bg-ink/[0.06]", className)}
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
            "flex items-center justify-center rounded-full bg-raised text-ink-subtle ring-1 ring-line",
            compact ? "h-9 w-9 [&_svg]:h-4 [&_svg]:w-4" : "h-12 w-12 [&_svg]:h-5 [&_svg]:w-5",
          )}
        >
          {icon}
        </div>
      )}
      <div className="space-y-1">
        <p className={cn("font-semibold text-ink", compact ? "text-[13px]" : "text-sm")}>{title}</p>
        {description && (
          <p
            className={cn(
              "mx-auto max-w-xs text-ink-subtle",
              compact ? "text-xs leading-5" : "text-[13px] leading-6",
            )}
          >
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

type AlertTone = "success" | "warning" | "danger" | "info";

const ALERT_STYLES: Record<AlertTone, { box: string; icon: ReactNode }> = {
  success: {
    box: "bg-success-soft text-success ring-success/15",
    icon: <CircleCheckIcon className="h-4 w-4" />,
  },
  warning: {
    box: "bg-warning-soft text-warning ring-warning/15",
    icon: <AlertIcon className="h-4 w-4" />,
  },
  danger: {
    box: "bg-danger-soft text-danger ring-danger/15",
    icon: <AlertIcon className="h-4 w-4" />,
  },
  info: {
    box: "bg-info-soft text-info ring-info/15",
    icon: <InfoIcon className="h-4 w-4" />,
  },
};

interface AlertProps {
  tone?: AlertTone;
  children: ReactNode;
  title?: string;
  onDismiss?: () => void;
  className?: string;
}

export function Alert({ tone = "info", children, title, onDismiss, className }: AlertProps) {
  const style = ALERT_STYLES[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-card px-3 py-2.5 text-[13px] leading-5 ring-1 ring-inset",
        style.box,
        className,
      )}
    >
      <span className="mt-px shrink-0">{style.icon}</span>
      <div className="min-w-0 flex-1 space-y-0.5">
        {title && <p className="font-semibold">{title}</p>}
        <div className="[&_a]:underline">{children}</div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Fechar aviso"
          className="rounded-full p-1 transition-colors hover:bg-black/5"
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
