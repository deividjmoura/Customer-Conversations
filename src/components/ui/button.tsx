import { cn } from "@/lib/utils";
import { LoaderIcon } from "./icons";
import type { ButtonHTMLAttributes, Ref } from "react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "tint"
  | "soft"
  | "danger"
  | "danger-solid";

export type ButtonSize = "sm" | "md" | "lg" | "icon" | "icon-md" | "icon-sm";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-press",
  secondary:
    "border border-line-strong bg-surface text-ink hover:bg-surface-2 active:bg-surface-2",
  ghost:
    "text-ink-2 hover:bg-surface-2 hover:text-ink active:bg-surface-2",
  tint:
    "bg-primary-tint text-primary hover:opacity-90 active:opacity-85",
  soft:
    "bg-primary-tint text-primary hover:opacity-90 active:opacity-85",
  danger:
    "text-danger hover:bg-danger-tint active:bg-danger-tint",
  "danger-solid":
    "bg-danger text-danger-on hover:opacity-90 active:opacity-85",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-2 rounded-control px-3 text-body font-semibold",
  md: "h-10 gap-2 rounded-md px-4 text-body font-semibold",
  lg: "h-12 gap-2 rounded-md px-5 text-body font-semibold",
  icon: "h-10 w-10 rounded-md",
  "icon-md": "h-9 w-9 rounded-md",
  "icon-sm": "h-8 w-8 rounded-control",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  children,
  className,
  type = "button",
  ...props
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        "transition-[background-color,border-color,color,opacity,transform] duration-150 ease-emphasized",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {loading && <LoaderIcon className="h-4 w-4 shrink-0 animate-spin" />}
      {children}
    </button>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Rótulo acessível; também usado como tooltip nativo. */
  label: string;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: Extract<ButtonSize, "icon" | "icon-md" | "icon-sm">;
  className?: string;
  /** Ref do elemento DOM (React 19): usado por menus/popovers para devolver o foco. */
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  children,
  variant = "ghost",
  size = "icon-md",
  className,
  type = "button",
  title,
  ...props
}: IconButtonProps) {
  return (
    <Button
      type={type}
      variant={variant}
      size={size}
      aria-label={label}
      title={title ?? label}
      className={cn("[&_svg]:h-4 [&_svg]:w-4", className)}
      {...props}
    >
      {children}
    </Button>
  );
}
