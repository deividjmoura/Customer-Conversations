import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Conversas | Atendimento ao Cliente",
  description:
    "Módulo de visualização de conversas de clientes (WhatsApp) integrado ao Supabase.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen bg-slate-50 font-sans">{children}</body>
    </html>
  );
}
