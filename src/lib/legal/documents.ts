import { readFileSync } from "node:fs";
import path from "node:path";
import { LEGAL_DOCUMENT_VERSIONS } from "./supplier";

export type LegalDocumentSlug =
  | "privacy"
  | "terms"
  | "acceptable-use"
  | "security"
  | "dpa"
  | "retention"
  | "whatsapp-consent"
  | "incident-response";

export interface LegalDocumentDescriptor {
  slug: LegalDocumentSlug;
  route: string;
  fileName: string;
  title: string;
  navLabel: string;
  description: string;
  version: string;
  updatedAt: string;
}

export const LEGAL_DOCUMENTS: Record<LegalDocumentSlug, LegalDocumentDescriptor> = {
  privacy: {
    slug: "privacy",
    route: "/privacidade",
    fileName: "PRIVACY-POLICY.md",
    title: "Política de Privacidade",
    navLabel: "Privacidade",
    description:
      "Como o Customer Conversations trata dados de cadastro por e-mail, organizações, conexões WhatsApp, conversas, mídias e direitos LGPD.",
    version: LEGAL_DOCUMENT_VERSIONS.privacyPolicy,
    updatedAt: "03/12/2026",
  },
  terms: {
    slug: "terms",
    route: "/termos",
    fileName: "TERMS-OF-USE.md",
    title: "Termos de Uso",
    navLabel: "Termos de Uso",
    description:
      "Regras de cadastro e acesso por e-mail, responsabilidades do cliente e do fornecedor, conexão WhatsApp e limites operacionais.",
    version: LEGAL_DOCUMENT_VERSIONS.termsOfUse,
    updatedAt: "03/12/2026",
  },
  "acceptable-use": {
    slug: "acceptable-use",
    route: "/uso-aceitavel",
    fileName: "ACCEPTABLE-USE.md",
    title: "Política de Uso Aceitável",
    navLabel: "Uso Aceitável",
    description:
      "Condutas permitidas, proibição de spam e fraude, transparência com equipes de atendimento e integridade da Plataforma.",
    version: LEGAL_DOCUMENT_VERSIONS.acceptableUse,
    updatedAt: "03/12/2026",
  },
  security: {
    slug: "security",
    route: "/seguranca",
    fileName: "SECURITY-POLICY.md",
    title: "Política de Segurança da Informação",
    navLabel: "Segurança",
    description:
      "Controles técnicos implementados: isolamento multi-tenant via RLS, autenticação sem senha, menor privilégio e proteção de mídias.",
    version: LEGAL_DOCUMENT_VERSIONS.securityPolicy,
    updatedAt: "03/12/2026",
  },
  dpa: {
    slug: "dpa",
    route: "/dpa",
    fileName: "DATA-PROCESSING-AGREEMENT.md",
    title: "Acordo de Tratamento de Dados Pessoais (DPA)",
    navLabel: "DPA",
    description:
      "Relação entre Empresa Cliente (Controladora) e Fornecedor (Operador), instruções documentadas, suboperadores e incidentes.",
    version: LEGAL_DOCUMENT_VERSIONS.dpa,
    updatedAt: "03/12/2026",
  },
  retention: {
    slug: "retention",
    route: "/retencao-e-exclusao",
    fileName: "DATA-RETENTION-AND-DELETION.md",
    title: "Política de Retenção, Desconexão e Exclusão",
    navLabel: "Retenção e Exclusão",
    description:
      "Diferença entre arquivar, desconectar, redefinir sessão e excluir conexões, matriz de retenção e encerramento.",
    version: LEGAL_DOCUMENT_VERSIONS.dataRetention,
    updatedAt: "03/12/2026",
  },
  "whatsapp-consent": {
    slug: "whatsapp-consent",
    route: "/consentimento-whatsapp",
    fileName: "WHATSAPP-CONNECTION-CONSENT.md",
    title: "Termo de Consentimento para Conexão WhatsApp",
    navLabel: "Conexão WhatsApp",
    description:
      "Transparência sobre a integração não oficial (Baileys), declarações exigidas do administrador antes do pareamento e revogação.",
    version: LEGAL_DOCUMENT_VERSIONS.whatsappConnectionConsent,
    updatedAt: "03/12/2026",
  },
  "incident-response": {
    slug: "incident-response",
    route: "/resposta-a-incidentes",
    fileName: "INCIDENT-RESPONSE.md",
    title: "Plano de Resposta a Incidentes de Segurança",
    navLabel: "Resposta a Incidentes",
    description:
      "Procedimento de triagem, contenção, investigação e comunicação de incidentes de segurança envolvendo dados pessoais.",
    version: LEGAL_DOCUMENT_VERSIONS.incidentResponse,
    updatedAt: "03/12/2026",
  },
};

const MARKDOWN_LINK_MAP: Record<string, string> = {
  "PRIVACY-POLICY.md": "/privacidade",
  "TERMS-OF-USE.md": "/termos",
  "ACCEPTABLE-USE.md": "/uso-aceitavel",
  "SECURITY-POLICY.md": "/seguranca",
  "DATA-PROCESSING-AGREEMENT.md": "/dpa",
  "DATA-RETENTION-AND-DELETION.md": "/retencao-e-exclusao",
  "WHATSAPP-CONNECTION-CONSENT.md": "/consentimento-whatsapp",
  "INCIDENT-RESPONSE.md": "/resposta-a-incidentes",
  "README.md": "/privacidade",
  "LEGAL-REVIEW-CHECKLIST.md": "/seguranca",
};

export function resolveLegalHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  const [basePath, hash] = trimmed.split("#");
  const normalizedBase = basePath.replace(/^\.\//, "");
  const mapped = MARKDOWN_LINK_MAP[normalizedBase];
  if (mapped) {
    return hash ? `${mapped}#${hash}` : mapped;
  }
  return trimmed;
}

export function loadLegalDocumentMarkdown(slug: LegalDocumentSlug): {
  descriptor: LegalDocumentDescriptor;
  markdown: string;
} {
  const descriptor = LEGAL_DOCUMENTS[slug];
  const filePath = path.join(process.cwd(), "docs", "legal", descriptor.fileName);
  const markdown = readFileSync(filePath, "utf8");
  return { descriptor, markdown };
}
