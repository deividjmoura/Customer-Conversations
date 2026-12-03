import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Política de Uso Aceitável",
  description:
    "Regras de conduta, prevenção a spam e governança de uso no Customer Conversations.",
};

export default function UsoAceitavelPage() {
  return <LegalDocumentPage slug="acceptable-use" />;
}
