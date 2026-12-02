import { cn } from "@/lib/utils";
import { type Tone } from "@/lib/status";
import { WifiOffIcon } from "./icons";
import type { ReactNode } from "react";

type BadgeVariant = "default" | "brand" | "success" | "warning" | "danger" | "neutral";

const LEGACY_TONE: Record<BadgeVariant, Tone> = {
  default: "neutral",
  brand: "accent",
  success: "success",
  warning: "warning",
  danger: "danger",
  neutral: "neutral",
};

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "bg-neutral-tint text-neutral border-neutral-border",
  accent: "bg-primary-tint text-primary border-primary-border",
  success: "bg-ok-tint text-ok border-ok-border",
  warning: "bg-warn-tint text-warn border-warn-border",
  danger: "bg-danger-tint text-danger border-danger-border",
  info: "bg-primary-tint text-primary border-primary-border",
};

const DOT_CLASSES: Record<Tone, string> = {
  neutral: "bg-neutral",
  accent: "bg-primary",
  success: "bg-ok",
  warning: "bg-warn",
  danger: "bg-danger",
  info: "bg-primary",
};

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  tone?: Tone;
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
}

/**
 * Chip / Selo padronizado (altura 24px, raio full, padding 0 10px, fonte 12/500).
 */
export function Badge({ children, variant = "default", tone, dot, icon, className }: BadgeProps) {
  const resolved = tone ?? LEGACY_TONE[variant];
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-caption font-medium",
        TONE_CLASSES[resolved],
        className,
      )}
    >
      {icon ? (
        <span className="shrink-0 [&_svg]:h-3.5 [&_svg]:w-3.5">{icon}</span>
      ) : (
        dot && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASSES[resolved])} aria-hidden />
      )}
      {children}
    </span>
  );
}

/** Selo de estado com ponto colorido (ou ícone contextual) e texto explícito. */
export function StatusPill({
  tone,
  label,
  icon,
  className,
  title,
}: {
  tone: Tone;
  label: string;
  icon?: ReactNode;
  className?: string;
  title?: string;
}) {
  const offline = label.toLowerCase().includes("indisponível");
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-caption font-medium",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {icon ? (
        <span className="shrink-0 [&_svg]:h-3.5 [&_svg]:w-3.5">{icon}</span>
      ) : offline ? (
        <WifiOffIcon className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASSES[tone])} aria-hidden />
      )}
      {label}
    </span>
  );
}
