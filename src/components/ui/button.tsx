import { cn } from "@/lib/utils";
import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "soft" | "danger";
type ButtonSize = "sm" | "md" | "icon" | "icon-sm";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-accent-fg shadow-card hover:bg-accent-strong active:bg-accent-strong disabled:shadow-none",
  secondary:
    "border border-line bg-surface text-ink shadow-card hover:border-line-strong hover:bg-raised",
  ghost: "text-ink-muted hover:bg-ink/5 hover:text-ink",
  soft: "bg-accent-soft text-accent-strong hover:bg-accent-ring/60",
  danger: "bg-danger text-white shadow-card hover:brightness-95",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 text-[13px]",
  md: "h-10 gap-2 px-4 text-sm",
  icon: "h-10 w-10",
  "icon-sm": "h-8 w-8",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-control font-medium",
        "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-emphasized",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        "disabled:pointer-events-none disabled:opacity-45",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Rótulo acessível; também usado como tooltip nativo. */
  label: string;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: Extract<ButtonSize, "icon" | "icon-sm">;
  className?: string;
}

export function IconButton({
  label,
  children,
  variant = "ghost",
  size = "icon-sm",
  className,
  type = "button",
  ...props
}: IconButtonProps) {
  return (
    <Button
      type={type}
      variant={variant}
      size={size}
      aria-label={label}
      title={label}
      className={cn("[&_svg]:h-4 [&_svg]:w-4", className)}
      {...props}
    >
      {children}
    </Button>
  );
}
