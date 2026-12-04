import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Segurança da Informação",
  description:
    "Política de Segurança da Informação e isolamento multi-tenant do Customer Conversations.",
};

export default function SegurancaPage() {
  return <LegalDocumentPage slug="security" />;
}
