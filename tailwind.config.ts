import type { Config } from "tailwindcss";

/**
 * Tokens visuais do sistema "Lagom Fjord".
 *
 * Todas as cores apontam exclusivamente para variáveis CSS declaradas em
 * `src/app/globals.css`, atendendo aos temas Claro, Escuro e Sistema sem
 * necessidade de variantes `dark:` nos componentes.
 */
const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // WhatsApp palette stays centralized in globals.css; existing semantic tokens remain compatible.
        "wa-dark-bg": "var(--wa-dark-bg)",
        "wa-panel-bg": "var(--wa-panel-bg)",
        "wa-chat-bg": "var(--wa-chat-bg)",
        "wa-hover-bg": "var(--wa-hover-bg)",
        "wa-active-bg": "var(--wa-active-bg)",
        "wa-border": "var(--wa-border)",
        "wa-separator": "var(--wa-separator)",
        "wa-emerald": "var(--wa-emerald)",
        "wa-emerald-hover": "var(--wa-emerald-hover)",
        "wa-bubble-out": "var(--wa-bubble-out)",
        "wa-bubble-in": "var(--wa-bubble-in)",
        "wa-dark-surface": "var(--wa-dark-surface)",
        "wa-text-primary": "var(--wa-text-primary)",
        "wa-text-secondary": "var(--wa-text-secondary)",
        "wa-check-read": "var(--wa-check-read)",
        bg: "var(--bg)",
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        surface: {
          DEFAULT: "var(--surface)",
          2: "var(--surface-2)",
        },
        raised: "rgb(var(--raised) / <alpha-value>)",
        line: {
          DEFAULT: "var(--line)",
          strong: "var(--line-strong)",
        },
        ink: {
          DEFAULT: "rgb(var(--ink-rgb) / <alpha-value>)",
          2: "var(--ink-2)",
          3: "var(--ink-3)",
          muted: "var(--ink-2)",
          subtle: "rgb(var(--rail-icon-rgb) / <alpha-value>)",
          faint: "var(--ink-3)",
          inverse: "var(--on-primary)",
        },
        primary: {
          DEFAULT: "var(--primary)",
          hover: "var(--primary-hover)",
          press: "var(--primary-press)",
          tint: "var(--primary-tint)",
          border: "var(--primary-border)",
        },
        "on-primary": "var(--on-primary)",
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          strong: "rgb(var(--accent-strong) / <alpha-value>)",
          soft: "rgb(var(--accent-soft) / <alpha-value>)",
          ring: "rgb(var(--accent-ring) / <alpha-value>)",
          fg: "rgb(var(--accent-fg) / <alpha-value>)",
        },
        bubble: {
          out: "var(--bubble-out)",
          in: "var(--bubble-in)",
          "out-ink": "var(--bubble-out-ink)",
          "out-meta": "var(--bubble-out-meta)",
          "out-surface": "var(--bubble-out-surface)",
          "out-line": "var(--bubble-out-line)",
        },
        ok: {
          DEFAULT: "rgb(var(--ok-rgb) / <alpha-value>)",
          tint: "var(--ok-tint)",
          border: "var(--ok-border)",
        },
        warn: {
          DEFAULT: "rgb(var(--warn-rgb) / <alpha-value>)",
          tint: "var(--warn-tint)",
          border: "var(--warn-border)",
        },
        danger: {
          DEFAULT: "rgb(var(--danger-rgb) / <alpha-value>)",
          tint: "var(--danger-tint)",
          soft: "rgb(var(--danger-soft) / <alpha-value>)",
          border: "var(--danger-border)",
          on: "var(--on-danger)",
        },
        violet: {
          DEFAULT: "var(--violet)",
          tint: "var(--violet-tint)",
          border: "var(--violet-border)",
          50: "var(--violet-tint)",
          100: "var(--violet-tint)",
          200: "var(--violet-border)",
          600: "var(--violet)",
          700: "var(--violet)",
        },
        neutral: {
          DEFAULT: "var(--neutral)",
          tint: "var(--neutral-tint)",
          border: "var(--neutral-border)",
        },
        success: {
          DEFAULT: "rgb(var(--success) / <alpha-value>)",
          soft: "rgb(var(--success-soft) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--warning) / <alpha-value>)",
          soft: "rgb(var(--warning-soft) / <alpha-value>)",
        },
        info: {
          DEFAULT: "rgb(var(--info) / <alpha-value>)",
          soft: "rgb(var(--info-soft) / <alpha-value>)",
        },
        overlay: {
          DEFAULT: "var(--overlay)",
          soft: "var(--overlay-soft)",
        },
        sidebar: {
          DEFAULT: "rgb(var(--sidebar) / <alpha-value>)",
          raised: "rgb(var(--sidebar-raised) / <alpha-value>)",
          line: "rgb(var(--sidebar-line) / <alpha-value>)",
          ink: "rgb(var(--sidebar-ink) / <alpha-value>)",
          muted: "rgb(var(--sidebar-muted) / <alpha-value>)",
        },
      },
      fontFamily: {
        display: [
          "var(--font-display)",
          "var(--font-sans)",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "sans-serif",
        ],
        sans: [
          "var(--font-sans)",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "ui-monospace",
          "SF Mono",
          "Menlo",
          "Consolas",
          "monospace",
        ],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem" }],
        caption: ["0.75rem", { lineHeight: "1rem" }],
        aux: ["0.8125rem", { lineHeight: "1.125rem" }],
        body: ["0.875rem", { lineHeight: "1.25rem" }],
        bubble: ["0.9375rem", { lineHeight: "1.375rem" }],
        "modal-title": ["1.25rem", { lineHeight: "1.625rem" }],
        "page-title": ["1.5rem", { lineHeight: "1.875rem" }],
      },
      borderRadius: {
        xs: "var(--r-xs)",
        control: "var(--r-sm)",
        md: "var(--r-md)",
        lg: "var(--r-lg)",
        xl: "var(--r-xl)",
        full: "var(--r-full)",
        card: "var(--r-md)",
        panel: "var(--r-lg)",
        bubble: "var(--message-radius, 18px)",
        tail: "6px",
      },
      boxShadow: {
        e1: "var(--e1)",
        e2: "var(--e2)",
        e3: "var(--e3)",
        card: "var(--e1)",
        raised: "var(--e2)",
        pop: "var(--e2)",
        drawer: "var(--e3)",
      },
      transitionTimingFunction: {
        emphasized: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      },
      keyframes: {
        "dialog-in": {
          "0%": { opacity: "0", transform: "scale(0.98)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "sheet-up": {
          "0%": { opacity: "0", transform: "translateY(20px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "popover-in": {
          "0%": { opacity: "0", transform: "translateY(-2px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "slide-left": {
          "0%": { opacity: "0", transform: "translateX(16px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.45" },
        },
        "dock-ping": {
          "0%": { transform: "scale(1)" },
          "50%": { transform: "scale(1.28)" },
          "100%": { transform: "scale(1)" },
        },
      },
      animation: {
        "dialog-in": "dialog-in 200ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "sheet-up": "sheet-up 200ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "popover-in": "popover-in 120ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "slide-left": "slide-left 320ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "pulse-soft": "pulse-soft 1.4s ease-in-out infinite",
        "dock-ping": "dock-ping 320ms cubic-bezier(0.2, 0.8, 0.2, 1) 1",
      },
    },
  },
  plugins: [],
};

export default config;
