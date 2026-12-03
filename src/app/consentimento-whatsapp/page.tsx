import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";

export const metadata: Metadata = {
  title: "Consentimento para Conexão WhatsApp",
  description:
    "Transparência técnica sobre a conexão Baileys, responsabilidades e declarações exigidas antes de parear um número.",
};

export default function ConsentimentoWhatsappPage() {
  return <LegalDocumentPage slug="whatsapp-consent" />;
}
