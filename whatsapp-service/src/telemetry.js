// Logs JSON padronizados da camada de confiabilidade.
//
// Todos os eventos relevantes do outbox e da fila de ingestão usam os
// mesmos nomes de campo, para que dashboards/consultas no agregador de logs
// (Railway, Loki, etc.) funcionem sem tradutores:
//
//   session_id  — UUID da conexão WhatsApp (whatsapp_connections.id)
//   jid         — remote JID do chat (nunca o conteúdo da mensagem)
//   message_id  — external_message_id do Baileys (quando existir)
//   outbox_id   — id da linha em public.message_outbox (quando existir)
//   state       — estado da máquina do outbox / da fila de ingestão
//   event       — nome do evento (constantes abaixo)
//
// Nenhum campo carrega telefone completo, nome ou conteúdo de mensagem.

export const TELEMETRY_EVENTS = Object.freeze({
  OUTBOX_REGISTERED: "outbox_registered",
  OUTBOX_DISPATCHED: "outbox_dispatched",
  OUTBOX_PERSISTED: "outbox_persisted",
  OUTBOX_PERSIST_DEFERRED: "outbox_persist_deferred",
  OUTBOX_MARKED_AMBIGUOUS: "outbox_marked_ambiguous",
  OUTBOX_AMBIGUOUS_RESOLVED: "outbox_ambiguous_resolved",
  OUTBOX_SWEEP_FAILED: "outbox_sweep_failed",
  INGESTION_QUEUED: "ingestion_queued",
  INGESTION_RECOVERED: "ingestion_recovered",
  INGESTION_DISCARDED: "ingestion_discarded",
  RECONCILIATION_DONE: "reconciliation_done",
});

function sanitize(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value.slice(0, 200);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return String(value).slice(0, 200);
}

/**
 * Emite um evento estruturado. `fields` é filtrado para os campos padrão +
 * extras escalares já conhecidos; objetos arbitrários nunca são interpolados.
 */
export function emitTelemetry(logger, level, event, fields = {}) {
  const payload = {};
  for (const key of [
    "session_id",
    "jid",
    "message_id",
    "outbox_id",
    "state",
    "source",
    "attempts",
    "reason",
    "duration_ms",
    "count",
  ]) {
    if (fields[key] !== undefined) payload[key] = sanitize(fields[key]);
  }
  const target = typeof logger?.[level] === "function" ? logger[level] : logger?.info;
  if (typeof target !== "function") return;
  target.call(logger, payload, event);
}

/** Atalhos por nível, mantendo as chamadas no runtime enxutas. */
export function createTelemetry(logger) {
  return {
    info: (event, fields) => emitTelemetry(logger, "info", event, fields),
    warn: (event, fields) => emitTelemetry(logger, "warn", event, fields),
    error: (event, fields) => emitTelemetry(logger, "error", event, fields),
  };
}