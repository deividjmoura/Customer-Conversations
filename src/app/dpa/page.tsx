import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Acordo de Tratamento de Dados (DPA)",
  description:
    "Minuta do Acordo de Tratamento de Dados Pessoais (Controlador Cliente e Operador Fornecedor) do Customer Conversations.",
};

export default function DpaPage() {
  return <LegalDocumentPage slug="dpa" />;
}
