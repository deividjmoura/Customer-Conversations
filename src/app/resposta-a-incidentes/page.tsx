import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Plano de Resposta a Incidentes",
  description:
    "Procedimento operacional de triagem, contenção e comunicação de incidentes de segurança.",
};

export default function RespostaIncidentesPage() {
  return <LegalDocumentPage slug="incident-response" />;
}
