"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from "./icons";
import { Popover } from "./popover";

export type ThemeChoice = "system" | "light" | "dark";

const STORAGE_KEY = "cc-theme";

const OPTIONS: { value: ThemeChoice; label: string; icon: React.ReactNode }[] = [
  { value: "system", label: "Sistema", icon: <MonitorIcon className="h-4 w-4" /> },
  { value: "light", label: "Claro", icon: <SunIcon className="h-4 w-4" /> },
  { value: "dark", label: "Escuro", icon: <MoonIcon className="h-4 w-4" /> },
];

const LABELS: Record<ThemeChoice, string> = {
  system: "Sistema",
  light: "Claro",
  dark: "Escuro",
};

function readStoredTheme(): ThemeChoice {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    // armazenamento indisponível
  }
  return "system";
}

function resolveIsDark(choice: ThemeChoice): boolean {
  if (choice === "dark") return true;
  if (choice === "light") return false;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyThemeToDom(choice: ThemeChoice) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (choice === "light" || choice === "dark") {
    root.setAttribute("data-theme", choice);
  } else {
    root.removeAttribute("data-theme");
  }
  try {
    const bg = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (bg) {
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = "theme-color";
        document.head.appendChild(meta);
      }
      meta.content = bg;
    }
  } catch {
    // ambiente sem estilos computados
  }
}

/**
 * Alternador acessível entre os temas Sistema, Claro e Escuro (40x40).
 */
export function ThemeToggle({
  align = "right",
  className,
}: {
  align?: "left" | "right";
  className?: string;
}) {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [isDark, setIsDark] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const initial = readStoredTheme();
    setChoice(initial);
    setIsDark(resolveIsDark(initial));

    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
      const current = readStoredTheme();
      setIsDark(resolveIsDark(current));
      applyThemeToDom(current);
    };
    media.addEventListener("change", handleChange);

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const next = readStoredTheme();
      setChoice(next);
      setIsDark(resolveIsDark(next));
      applyThemeToDom(next);
    };
    window.addEventListener("storage", handleStorage);

    return () => {
      media.removeEventListener("change", handleChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = Math.max(
      0,
      OPTIONS.findIndex((item) => item.value === choice),
    );
    setActiveIndex(selectedIdx);
    const timer = window.setTimeout(() => {
      itemRefs.current[selectedIdx]?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, choice]);

  const selectTheme = useCallback((next: ThemeChoice) => {
    setChoice(next);
    setIsDark(resolveIsDark(next));
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // armazenamento indisponível
    }
    applyThemeToDom(next);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = (activeIndex + delta + OPTIONS.length) % OPTIONS.length;
      setActiveIndex(next);
      itemRefs.current[next]?.focus({ preventScroll: true });
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
      itemRefs.current[0]?.focus({ preventScroll: true });
    } else if (event.key === "End") {
      event.preventDefault();
      const last = OPTIONS.length - 1;
      setActiveIndex(last);
      itemRefs.current[last]?.focus({ preventScroll: true });
    }
  };

  const label = `Tema: ${LABELS[choice]}`;

  return (
    <div ref={containerRef} className={cn("relative inline-flex", className)} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-2",
          "transition-colors duration-150 ease-emphasized hover:bg-surface-2 hover:text-ink",
          open && "bg-surface-2 text-ink",
        )}
      >
        {isDark ? <MoonIcon className="h-5 w-5" /> : <SunIcon className="h-5 w-5" />}
      </button>

      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={containerRef}
        triggerRef={triggerRef}
        align={align}
        role="menu"
        aria-label="Escolher tema"
        className="min-w-[10.5rem]"
      >
        {OPTIONS.map((option, index) => {
          const checked = choice === option.value;
          return (
            <button
              key={option.value}
              ref={(node) => {
                itemRefs.current[index] = node;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={checked}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => selectTheme(option.value)}
              className={cn(
                "flex h-9 w-full items-center gap-2.5 rounded-control px-3 text-left text-body transition-colors duration-150",
                checked
                  ? "bg-primary-tint font-semibold text-primary"
                  : "font-medium text-ink hover:bg-surface-2",
              )}
            >
              <span className="shrink-0 text-current">{option.icon}</span>
              <span className="flex-1">{option.label}</span>
              {checked && <CheckIcon className="h-4 w-4 shrink-0 text-primary" />}
            </button>
          );
        })}
      </Popover>
    </div>
  );
}
