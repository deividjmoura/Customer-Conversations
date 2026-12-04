import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Termos de Uso",
  description:
    "Termos de Uso, regras de cadastro e responsabilidades no Customer Conversations.",
};

export default function TermosPage() {
  return <LegalDocumentPage slug="terms" />;
}
