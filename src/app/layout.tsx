import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

/**
 * Inter Variable e Bricolage Grotesque Variable empacotadas localmente
 * (zero requisições externas durante o build).
 */
const sans = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-sans",
  display: "swap",
  preload: true,
  weight: "100 900",
  fallback: [
    "ui-sans-serif",
    "system-ui",
    "-apple-system",
    "Segoe UI",
    "Roboto",
    "Helvetica Neue",
    "Arial",
    "sans-serif",
  ],
});

const display = localFont({
  src: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2",
  variable: "--font-display",
  display: "swap",
  preload: true,
  weight: "200 800",
  declarations: [{ prop: "font-stretch", value: "75% 100%" }],
  fallback: [
    "ui-sans-serif",
    "system-ui",
    "-apple-system",
    "Segoe UI",
    "sans-serif",
  ],
});

/**
 * Script mínimo antes da primeira pintura: aplica `data-theme` salvo em
 * `localStorage` ("cc-theme"), sincroniza `<meta name="theme-color">` a partir
 * do token `--bg` computado e só habilita a transição de tema após pintar.
 */
const THEME_INIT_SCRIPT = `(function(){try{var k="cc-theme",v=localStorage.getItem(k),d=document.documentElement;if(v==="light"||v==="dark"){d.setAttribute("data-theme",v);}else{d.removeAttribute("data-theme");}var sync=function(){try{var bg=getComputedStyle(d).getPropertyValue("--bg").trim();if(!bg)return;var m=document.querySelector('meta[name="theme-color"]');if(!m){m=document.createElement("meta");m.name="theme-color";document.head.appendChild(m);}m.content=bg;}catch(_){}};sync();requestAnimationFrame(function(){sync();requestAnimationFrame(function(){d.classList.add("theme-ready");});});}catch(_){}})();`;

export const metadata: Metadata = {
  title: {
    default: "Customer Conversations — Central de atendimento",
    template: "%s · Customer Conversations",
  },
  description:
    "Central de atendimento para conversas de WhatsApp: fila de trabalho, histórico paginado, etiquetas e conexões por número.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${sans.variable} ${display.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-bg font-sans text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
