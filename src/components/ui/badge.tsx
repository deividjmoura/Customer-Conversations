import { cn } from "@/lib/utils";
import { TONE_DOT, TONE_PILL, type Tone } from "@/lib/status";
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

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  tone?: Tone;
  dot?: boolean;
  className?: string;
}

export function Badge({ children, variant = "default", tone, dot, className }: BadgeProps) {
  const resolved = tone ?? LEGACY_TONE[variant];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-semibold ring-1 ring-inset",
        TONE_PILL[resolved],
        className,
      )}
    >
      {dot && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[resolved])} />}
      {children}
    </span>
  );
}

/** Selo de estado com ponto colorido — usado para conexão e conversa. */
export function StatusPill({
  tone,
  label,
  className,
  title,
}: {
  tone: Tone;
  label: string;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-semibold ring-1 ring-inset",
        TONE_PILL[tone],
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />
      {label}
    </span>
  );
}
