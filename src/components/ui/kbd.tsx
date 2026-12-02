import { cn } from "@/lib/utils";
import type { HTMLAttributes } from "react";

/**
 * Representação visual de tecla de atalho (altura 20px, raio xs 6px, mono 11px).
 */
export function Kbd({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 items-center justify-center gap-0.5 rounded-xs border border-line bg-surface-2 px-1.5 font-mono text-[11px] font-medium leading-none text-ink-2",
        className,
      )}
      {...props}
    >
      {children}
    </kbd>
  );
}
