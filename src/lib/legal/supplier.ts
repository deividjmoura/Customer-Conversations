/**
 * Identificação institucional oficial do fornecedor do software Customer Conversations.
 *
 * Conferido conforme cadastro empresarial oficial:
 * - Nunca publicar CPF ou endereço residencial.
 * - Não confundir o fornecedor do software com cada empresa cliente (tenant/organização).
 */
export const SUPPLIER_IDENTITY = {
  productName: "Customer Conversations",
  legalName: "69.987.201 DEIVID DE JESUS DE MOURA",
  ownerName: "Deivid de Jesus de Moura",
  cnpj: "69.987.201/0001-20",
  legalForm: "Empresário individual — Microempreendedor Individual (MEI)",
  registrationStatus: "ATIVA",
  contactEmail: "servicosdegestaoqradmin@gmail.com",
  pendingConfirmationMarker: "[CONFIRMAR COM O TITULAR]",
} as const;

export const LEGAL_DOCUMENT_VERSIONS = {
  termsOfUse: "0.2-draft",
  privacyPolicy: "0.2-draft",
  acceptableUse: "0.2-draft",
  securityPolicy: "0.2-draft",
  dpa: "0.2-draft",
  dataRetention: "0.2-draft",
  incidentResponse: "0.2-draft",
  whatsappConnectionConsent: "0.2-draft",
} as const;

export const LEGAL_PUBLIC_ROUTES = [
  { href: "/privacidade", label: "Política de Privacidade", shortLabel: "Privacidade" },
  { href: "/termos", label: "Termos de Uso", shortLabel: "Termos de Uso" },
  { href: "/uso-aceitavel", label: "Uso Aceitável", shortLabel: "Uso Aceitável" },
  { href: "/seguranca", label: "Segurança", shortLabel: "Segurança" },
  { href: "/dpa", label: "Acordo de Dados (DPA)", shortLabel: "DPA" },
  {
    href: "/consentimento-whatsapp",
    label: "Conexão WhatsApp",
    shortLabel: "Conexão WhatsApp",
  },
  { href: "/contato", label: "Contato e Privacidade", shortLabel: "Contato/Privacidade" },
] as const;

export const PUBLIC_LEGAL_PATHNAMES = new Set<string>([
  "/privacidade",
  "/termos",
  "/uso-aceitavel",
  "/seguranca",
  "/dpa",
  "/retencao-e-exclusao",
  "/consentimento-whatsapp",
  "/resposta-a-incidentes",
  "/contato",
]);

export function isPublicLegalPath(pathname: string): boolean {
  return PUBLIC_LEGAL_PATHNAMES.has(pathname);
}
