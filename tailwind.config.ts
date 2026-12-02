import type { Config } from "tailwindcss";

/**
 * Tokens visuais do produto.
 *
 * As cores são triplas RGB em variáveis CSS (ver `globals.css`), o que permite
 * `bg-accent/12` e mantém um único ponto de mudança para toda a interface.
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
        canvas: "rgb(var(--canvas) / <alpha-value>)",
        surface: "rgb(var(--surface) / <alpha-value>)",
        raised: "rgb(var(--raised) / <alpha-value>)",
        ink: {
          DEFAULT: "rgb(var(--ink) / <alpha-value>)",
          muted: "rgb(var(--ink-muted) / <alpha-value>)",
          subtle: "rgb(var(--ink-subtle) / <alpha-value>)",
          faint: "rgb(var(--ink-faint) / <alpha-value>)",
          inverse: "rgb(var(--ink-inverse) / <alpha-value>)",
        },
        line: {
          DEFAULT: "rgb(var(--line) / <alpha-value>)",
          strong: "rgb(var(--line-strong) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--accent) / <alpha-value>)",
          strong: "rgb(var(--accent-strong) / <alpha-value>)",
          soft: "rgb(var(--accent-soft) / <alpha-value>)",
          ring: "rgb(var(--accent-ring) / <alpha-value>)",
          fg: "rgb(var(--accent-fg) / <alpha-value>)",
        },
        // Mantido para não quebrar imports antigos; aponta para o acento atual.
        brand: {
          50: "rgb(var(--accent-soft) / <alpha-value>)",
          100: "rgb(var(--accent-soft) / <alpha-value>)",
          200: "rgb(var(--accent-ring) / <alpha-value>)",
          300: "rgb(var(--accent-ring) / <alpha-value>)",
          400: "rgb(var(--accent) / <alpha-value>)",
          500: "rgb(var(--accent) / <alpha-value>)",
          600: "rgb(var(--accent) / <alpha-value>)",
          700: "rgb(var(--accent-strong) / <alpha-value>)",
          800: "rgb(var(--accent-strong) / <alpha-value>)",
          900: "rgb(var(--accent-strong) / <alpha-value>)",
          950: "rgb(var(--accent-strong) / <alpha-value>)",
        },
        success: {
          DEFAULT: "rgb(var(--success) / <alpha-value>)",
          soft: "rgb(var(--success-soft) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--warning) / <alpha-value>)",
          soft: "rgb(var(--warning-soft) / <alpha-value>)",
        },
        danger: {
          DEFAULT: "rgb(var(--danger) / <alpha-value>)",
          soft: "rgb(var(--danger-soft) / <alpha-value>)",
        },
        info: {
          DEFAULT: "rgb(var(--info) / <alpha-value>)",
          soft: "rgb(var(--info-soft) / <alpha-value>)",
        },
        // Paleta exclusiva das etiquetas (mantém o nome "violet" esperado pela API).
        violet: {
          50: "#F3EFFA",
          100: "#EBE4F6",
          200: "#DED2EF",
          600: "#6A4F9B",
          700: "#5B4188",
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
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        "2xs": ["0.6875rem", { lineHeight: "1rem", letterSpacing: "0.01em" }],
        "3xl": ["1.75rem", { lineHeight: "2.125rem", letterSpacing: "-0.02em" }],
      },
      borderRadius: {
        control: "0.625rem",
        card: "0.875rem",
        panel: "1.125rem",
      },
      boxShadow: {
        card: "0 1px 2px rgb(15 23 42 / 0.04), 0 1px 3px rgb(15 23 42 / 0.05)",
        raised: "0 1px 2px rgb(15 23 42 / 0.05), 0 8px 20px -12px rgb(15 23 42 / 0.18)",
        pop: "0 12px 40px -16px rgb(15 23 42 / 0.28), 0 2px 8px rgb(15 23 42 / 0.06)",
        drawer: "-24px 0 60px -32px rgb(15 23 42 / 0.35)",
        // Halo discreto do indicador de página ativa no dock flutuante.
        "dock-dot": "0 0 0 3px rgb(var(--accent) / 0.14)",
      },
      transitionTimingFunction: {
        emphasized: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      },
      keyframes: {
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(6px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "slide-left": {
          "0%": { opacity: "0", transform: "translateX(16px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translateY(12px) scale(0.99)" },
          "100%": { opacity: "1", transform: "translateY(0) scale(1)" },
        },
        "slide-in-left": {
          "0%": { opacity: "0", transform: "translateX(-16px)" },
          "100%": { opacity: "1", transform: "translateX(0)" },
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.45" },
        },
      },
      animation: {
        "fade-in": "fade-in 0.18s ease-out both",
        "fade-up": "fade-up 0.24s cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "slide-left": "slide-left 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "slide-in-left": "slide-in-left 0.22s cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "slide-up": "slide-up 0.2s cubic-bezier(0.2, 0.8, 0.2, 1) both",
        "pulse-soft": "pulse-soft 1.8s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
