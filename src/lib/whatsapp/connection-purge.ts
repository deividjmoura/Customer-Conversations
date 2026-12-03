// Contrato compartilhado da exclusão definitiva de conexão WhatsApp
// (rota `/api/whatsapp/connections/[id]/purge` e diálogo do painel).

/** Bloqueios emitidos por `private.whatsapp_connection_purge_report` (0039). */
export const PURGE_BLOCKER_MESSAGES: Record<string, string> = {
  unattributed_history:
    "Há mensagens históricas sem origem registrada (origin_connection_id vazio). Não é possível provar que pertencem somente a esta conexão, então nada será apagado por suposição.",
  foreign_origin_history:
    "Há mensagens nas conversas desta conexão registradas como originadas por outra conexão.",
  origin_outside_connection:
    "Há mensagens desta conexão em conversas de outra conexão. Apagá-las alteraria o histórico de outra conexão.",
  cross_tenant_conversations:
    "Há conversas vinculadas a esta conexão em outra organização. A exclusão foi bloqueada para preservar o isolamento entre organizações.",
  shared_media_reference:
    "Há mensagens de outra conexão que referenciam arquivos de mídia desta conexão no Storage.",
};

export function describePurgeBlockers(blockers: unknown): string[] {
  if (!Array.isArray(blockers)) return [];
  return blockers
    .filter((code): code is string => typeof code === "string")
    .map((code) => PURGE_BLOCKER_MESSAGES[code] ?? `Bloqueio de integridade: ${code}.`);
}

/**
 * Telefone digitado → formato do cadastro (`+<dígitos>`). Não completa DDI
 * nem aceita prefixos ambíguos: a confirmação precisa ser o número completo.
 */
export function canonicalConfirmationPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/** Contagens exibidas antes da confirmação (subset do relatório SQL). */
export interface PurgeReport {
  conversations?: number;
  messages?: number;
  media_messages?: number;
  storage_objects?: number;
  outbound_text_requests?: number;
  outbound_media_requests?: number;
  unattributed_messages?: number;
  customers_linked?: number;
  customers_shared_with_other_connections?: number;
  forwarded_copies_in_other_connections?: number;
  blockers?: string[];
}

export function parsePurgeReport(value: unknown): PurgeReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const report: PurgeReport = {};
  const numeric = [
    "conversations",
    "messages",
    "media_messages",
    "storage_objects",
    "outbound_text_requests",
    "outbound_media_requests",
    "unattributed_messages",
    "customers_linked",
    "customers_shared_with_other_connections",
    "forwarded_copies_in_other_connections",
  ] as const;
  for (const key of numeric) {
    const raw = source[key];
    const parsed = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (Number.isFinite(parsed)) report[key] = parsed;
  }
  report.blockers = Array.isArray(source.blockers)
    ? source.blockers.filter((item): item is string => typeof item === "string")
    : [];
  return report;
}

/** O DETAIL do Postgres chega como texto JSON em `error.details`. */
export function reportFromRpcDetails(details: unknown): PurgeReport | null {
  if (typeof details !== "string" || !details.trim()) return null;
  try {
    return parsePurgeReport(JSON.parse(details));
  } catch {
    return null;
  }
}
