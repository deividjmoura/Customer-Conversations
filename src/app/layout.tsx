import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

/**
 * Inter Variable empacotada localmente (sem requisição externa no build).
 * Uma única família, com pesos variáveis, garante hierarquia consistente.
 */
const sans = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  variable: "--font-sans",
  display: "swap",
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

export const metadata: Metadata = {
  title: {
    default: "Customer Conversations — Central de atendimento",
    template: "%s · Customer Conversations",
  },
  description:
    "Central de atendimento para conversas de WhatsApp: fila de trabalho, histórico paginado, etiquetas e conexões por número.",
};

export const viewport: Viewport = {
  themeColor: "#121a17",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={sans.variable}>
      <body className="min-h-screen bg-canvas font-sans text-ink antialiased">
        {children}
      </body>
    </html>
  );
}
