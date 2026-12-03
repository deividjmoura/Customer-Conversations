import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Política de Privacidade",
  description:
    "Política de Privacidade e tratamento de dados pessoais (LGPD) do Customer Conversations.",
};

export default function PrivacidadePage() {
  return <LegalDocumentPage slug="privacy" />;
}
