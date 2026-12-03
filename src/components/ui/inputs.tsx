"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";
import { TONE_DOT, type Tone } from "@/lib/status";
import { CheckIcon, ChevronDownIcon, CircleAlertIcon, SearchIcon, XIcon } from "./icons";
import { Popover } from "./popover";

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  label?: string;
}

export function SearchInput({
  value,
  onChange,
  placeholder = "Pesquisar…",
  className,
  label = "Pesquisar",
}: SearchInputProps) {
  return (
    <div className={cn("group relative", className)}>
      <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3 transition-colors group-focus-within:text-primary" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className={cn(
          "field h-10 pl-9 pr-8 text-body",
          "[&::-webkit-search-cancel-button]:appearance-none",
        )}
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Limpar pesquisa"
          className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <XIcon className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  dotTone?: Tone;
  disabled?: boolean;
}

interface SelectProps {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  disabledReason?: string;
  id?: string;
  name?: string;
  label?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
}

/**
 * Seletor customizado acessível (combobox + listbox) que substitui todo
 * seletor nativo mantendo o mesmo contrato `value` / `onChange`.
 */
export function Select({
  options,
  value,
  defaultValue,
  onChange,
  onValueChange,
  placeholder = "Selecionar…",
  disabled = false,
  disabledReason,
  id,
  name,
  label,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
}: SelectProps) {
  const listboxId = useId();
  // Valor inicial cai na primeira opção HABILITADA (não em options[0] cega).
  const [internalValue, setInternalValue] = useState(
    defaultValue ?? options.find((opt) => !opt.disabled)?.value ?? "",
  );
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const typeaheadRef = useRef({ buffer: "", lastTime: 0 });

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

  const currentValue = value !== undefined ? value : internalValue;
  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === currentValue) ?? null,
    [options, currentValue],
  );

  useEffect(() => {
    if (!open) return;
    const exactIdx = options.findIndex((opt) => opt.value === currentValue && !opt.disabled);
    const selectedIdx =
      exactIdx >= 0 ? exactIdx : Math.max(0, options.findIndex((opt) => !opt.disabled));
    setActiveIndex(selectedIdx);
    optionRefs.current[selectedIdx]?.scrollIntoView?.({ block: "nearest" });
  }, [open, options, currentValue]);

  const commitValue = useCallback(
    (nextValue: string) => {
      if (value === undefined) setInternalValue(nextValue);
      onValueChange?.(nextValue);
      if (onChange) {
        const synthetic = {
          target: { value: nextValue, name: name ?? "" },
          currentTarget: { value: nextValue, name: name ?? "" },
        } as unknown as ChangeEvent<HTMLSelectElement>;
        onChange(synthetic);
      }
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    },
    [value, onValueChange, onChange, name],
  );

  const moveActive = (startIndex: number, step: 1 | -1) => {
    if (options.length === 0) return;
    let index = startIndex;
    for (let count = 0; count < options.length; count += 1) {
      index = (index + step + options.length) % options.length;
      if (!options[index]?.disabled) {
        setActiveIndex(index);
        optionRefs.current[index]?.scrollIntoView?.({ block: "nearest" });
        return;
      }
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(activeIndex, 1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(activeIndex, -1);
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      const first = options.findIndex((opt) => !opt.disabled);
      if (first >= 0) {
        setActiveIndex(first);
        optionRefs.current[first]?.scrollIntoView?.({ block: "nearest" });
      }
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      for (let i = options.length - 1; i >= 0; i -= 1) {
        if (!options[i]?.disabled) {
          setActiveIndex(i);
          optionRefs.current[i]?.scrollIntoView?.({ block: "nearest" });
          break;
        }
      }
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const active = options[activeIndex];
      if (active && !active.disabled) {
        commitValue(active.value);
      }
      return;
    }

    if (event.key === "Tab") {
      setOpen(false);
      return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      const buffer =
        now - typeaheadRef.current.lastTime > 500
          ? event.key.toLowerCase()
          : typeaheadRef.current.buffer + event.key.toLowerCase();
      typeaheadRef.current = { buffer, lastTime: now };
      const match = options.findIndex(
        (opt) => !opt.disabled && opt.label.toLowerCase().startsWith(buffer),
      );
      if (match >= 0) {
        setActiveIndex(match);
        optionRefs.current[match]?.scrollIntoView?.({ block: "nearest" });
      }
    }
  };

  const activeOptionId =
    open && options[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      {name && <input type="hidden" name={name} value={currentValue} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        title={disabled && disabledReason ? disabledReason : undefined}
        aria-label={ariaLabel ?? label}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={cn(
          "field flex h-10 items-center justify-between gap-2 text-left text-body",
          !selectedOption && "text-ink-3",
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selectedOption?.dotTone && (
            <span
              className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[selectedOption.dotTone])}
              aria-hidden
            />
          )}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDownIcon
          className={cn(
            "h-4 w-4 shrink-0 text-ink-3 transition-transform duration-150 ease-emphasized",
            open && "rotate-180",
          )}
        />
      </button>

      <Popover
        id={listboxId}
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={containerRef}
        triggerRef={triggerRef}
        align="left"
        role="listbox"
        aria-label={ariaLabel ?? label ?? "Opções"}
        className="max-h-[280px] w-full min-w-[12rem] overflow-y-auto"
      >
        {options.map((option, index) => {
          const isSelected = option.value === currentValue;
          const isActive = index === activeIndex;
          return (
            <div
              key={`${option.value}-${index}`}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              id={`${listboxId}-opt-${index}`}
              role="option"
              aria-selected={isSelected}
              aria-disabled={option.disabled || undefined}
              onMouseEnter={() => !option.disabled && setActiveIndex(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                if (!option.disabled) commitValue(option.value);
              }}
              onClick={(event) => {
                // Cursor virtual de leitores de tela e toques assistidos
                // disparam click sem mousedown; sem este handler a opção não
                // era selecionável por tecnologia assistiva.
                event.preventDefault();
                if (!option.disabled) commitValue(option.value);
              }}
              className={cn(
                "flex h-9 cursor-pointer select-none items-center gap-2 rounded-control px-3 text-body transition-colors duration-150",
                option.disabled && "cursor-not-allowed opacity-45",
                isSelected
                  ? "bg-primary-tint font-semibold text-primary"
                  : isActive
                    ? "bg-surface-2 text-ink"
                    : "text-ink hover:bg-surface-2",
              )}
            >
              {option.dotTone && (
                <span
                  className={cn("h-2 w-2 shrink-0 rounded-full", TONE_DOT[option.dotTone])}
                  aria-hidden
                />
              )}
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {isSelected && <CheckIcon className="h-4 w-4 shrink-0 text-primary" />}
            </div>
          );
        })}
      </Popover>
    </div>
  );
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  count?: number;
  maxCount?: number;
  countSuffix?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Campo com rótulo 14px/600, dica 13px, contador alinhado à direita e erro acessível.
 */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  count,
  maxCount,
  countSuffix = "",
  children,
  className,
}: FieldProps) {
  const messageId = useId();
  const hasCounter = typeof count === "number" && typeof maxCount === "number";
  const ratio = hasCounter && maxCount > 0 ? count / maxCount : 0;
  const counterTone =
    hasCounter && count > maxCount
      ? "text-danger font-semibold"
      : ratio >= 0.9
        ? "text-warn font-medium"
        : "text-ink-3";

  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-body font-semibold text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <div className="flex items-start justify-between gap-2">
          <p id={messageId} role="alert" className="inline-flex items-center gap-1.5 text-aux font-medium text-danger">
            <CircleAlertIcon className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </p>
          {hasCounter && (
            <span className={cn("shrink-0 text-aux tabular-nums", counterTone)}>
              {count}/{maxCount}{countSuffix}
            </span>
          )}
        </div>
      ) : hint || hasCounter ? (
        <div className="flex items-baseline justify-between gap-3">
          {hint ? (
            <p id={messageId} className="text-aux leading-[18px] text-ink-3">
              {hint}
            </p>
          ) : (
            <span />
          )}
          {hasCounter && (
            <span className={cn("shrink-0 text-aux tabular-nums", counterTone)}>
              {count}/{maxCount}{countSuffix}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn("field h-10", className)} {...props} />;
}

export function TextArea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("field min-h-24 resize-y leading-relaxed", className)} {...props} />;
}
