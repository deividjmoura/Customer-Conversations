import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Retenção, Desconexão e Exclusão de Dados",
  description:
    "Política de Retenção, Desconexão e Exclusão de Dados do Customer Conversations.",
};

export default function RetencaoExclusaoPage() {
  return <LegalDocumentPage slug="retention" />;
}
