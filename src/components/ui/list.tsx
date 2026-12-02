import { cn } from "@/lib/utils";
import type { HTMLAttributes, LiHTMLAttributes } from "react";

/**
 * Contêiner de lista padronizado (raio lg 20px, borda 1px --line, divisor interno).
 * Substitui listas quadradas ou com grades rígidas.
 */
export function List({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLUListElement>) {
  return (
    <ul
      className={cn(
        "divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface",
        className,
      )}
      {...props}
    >
      {children}
    </ul>
  );
}

interface ListItemProps extends LiHTMLAttributes<HTMLLIElement> {
  selected?: boolean;
  interactive?: boolean;
}

export function ListItem({
  selected,
  interactive = true,
  className,
  children,
  ...props
}: ListItemProps) {
  return (
    <li
      data-selected={selected ? "true" : undefined}
      className={cn(
        "group/row min-h-[56px] px-4 py-3 transition-colors duration-150 ease-emphasized",
        interactive && "hover:bg-surface-2",
        selected && "bg-primary-tint hover:bg-primary-tint",
        className,
      )}
      {...props}
    >
      {children}
    </li>
  );
}

/**
 * Ações secundárias de linha: sempre visíveis em telas de toque e reveladas
 * por opacidade em hover/foco no desktop (permanecem acessíveis ao teclado).
 */
export function ListRowActions({
  className,
  children,
  alwaysVisible = false,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { alwaysVisible?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 transition-opacity duration-150",
        !alwaysVisible &&
          "sm:opacity-0 sm:group-hover/row:opacity-100 sm:group-focus-within/row:opacity-100",
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
