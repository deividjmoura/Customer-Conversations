// Worker de reconciliação do outbox de envio (Frente 2).
//
// Loop de fundo que fecha os três gaps que antes perdiam mensagens ou
// induziam reenvio duplicado:
//
//   1. `persist_pending` / `sent` stale — a mensagem JÁ foi confirmada pelo
//      WhatsApp, mas a gravação no banco falhou (ou o processo morreu entre
//      o `sent` e a persistência). O worker reexecuta SOMENTE a gravação,
//      que é idempotente pela chave (conversation_id, external_message_id).
//      socket.sendMessage nunca é chamado aqui.
//
//   2. `ambiguous` — timeout/queda de rede durante o disparo. O worker
//      consulta o histórico (eco outbound persistido pelo caminho normal de
//      upsert, casando chat + janela de tempo + conteúdo) para decidir:
//      eco encontrado => `completed`; carência esgotada sem eco => `failed`
//      (reenvio manual passa a ser seguro). Reenvio automático é
//      estruturalmente impossível: este worker não tem referência de socket.
//
//   3. `pending` stale — o handler que registrou a intenção morreu antes de
//      confirmar o disparo. O desfecho é desconhecido => marca `ambiguous`
//      (nunca `failed`, pois a mensagem pode ter saído) e deixa o ciclo
//      seguinte resolvê-la pelo eco.
//
// O lease de claim (60s no banco) evita colisão entre execuções sobrepostas
// e entre deployments (cada conexão é gerenciada por um único deployment).

import { OUTBOX_SWEEP_STATES, chatTypeForJid, outboxSweepAction, resolveAmbiguousOutcome } from "./outbox.js";
import { TELEMETRY_EVENTS, createTelemetry } from "./telemetry.js";

const DEFAULT_INTERVAL_MS = 15_000;
const DEFAULT_GRACE_MS = 10 * 60 * 1000;
const DEFAULT_CLAIM_LIMIT = 50;
const DEFAULT_CLAIM_LEASE_SECONDS = 60;
/** Janela de carência antes do disparo para tolerar relógios dessincronizados. */
const ECHO_WINDOW_BACKDATE_MS = 2 * 60 * 1000;

/** Constrói o evento de persistência a partir do payload registrado. */
export function buildPersistEvent(payload, remoteJid) {
  if (payload?.event && typeof payload.event === "object") {
    return { ...payload.event, source: payload.event.source === "history" ? "history" : "live" };
  }
  // Fallback defensivo para linhas antigas sem evento normalizado: a chave de
  // deduplicação (external_message_id) continua idêntica à do eco do upsert.
  // O tipo de conversa é derivado do JID canônico (individual/grupo/lista):
  // gravar um envio de grupo como "direct" faria a ingestão criar uma
  // conversa individual errada ou recusar a mensagem.
  const chatType = chatTypeForJid(remoteJid);
  const isDirect = chatType === "direct";
  const phone = String(payload?.phone ?? "").replace(/\D/g, "");
  return {
    external_message_id: payload?.externalMessageId ?? null,
    direction: "outbound",
    message_type: "text",
    content: typeof payload?.text === "string" ? payload.text : null,
    chat_jid: remoteJid,
    chat_type: chatType,
    chat_name: null,
    customer_phone: isDirect && phone ? `+${phone}` : null,
    customer_name: null,
    sender_jid: null,
    sender_name: null,
    sent_at: payload?.requestedAt ?? new Date().toISOString(),
    media_mime_type: null,
    media_filename: null,
    media_size_bytes: null,
    media_is_gif: false,
    source: "live",
  };
}

export class OutboxReconciler {
  constructor({
    supabase,
    logger,
    metrics = null,
    intervalMs = DEFAULT_INTERVAL_MS,
    graceMs = DEFAULT_GRACE_MS,
    claimLimit = DEFAULT_CLAIM_LIMIT,
    claimLeaseSeconds = DEFAULT_CLAIM_LEASE_SECONDS,
    now = () => Date.now(),
    autoStart = false,
  }) {
    if (!supabase || typeof supabase.claimOutboxSweep !== "function") {
      throw new Error("OutboxReconciler requer um supabase com claimOutboxSweep");
    }
    this.supabase = supabase;
    this.logger = logger;
    this.telemetry = createTelemetry(logger);
    this.metrics = metrics;
    this.intervalMs = Math.max(1_000, intervalMs);
    this.graceMs = Math.max(0, graceMs);
    this.claimLimit = claimLimit;
    this.claimLeaseSeconds = claimLeaseSeconds;
    this.now = now;
    this.running = false;
    this.stopped = true;
    this.timer = null;
    if (autoStart) this.start();
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.timer = setInterval(() => {
      void this.reconcileOnce().catch(() => {
        // reconcileOnce já trata os erros por linha; o catch aqui é a última
        // barreira para o interval nunca morrer.
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  bump(field, delta = 1) {
    if (this.metrics && typeof this.metrics === "object") {
      this.metrics[field] = (this.metrics[field] ?? 0) + delta;
    }
  }

  /** Um ciclo completo de reconciliação. Nunca reenvia mensagens. */
  async reconcileOnce() {
    if (this.running) return { skipped: "already_running" };
    this.running = true;
    const summary = { claimed: 0, persisted: 0, ambiguousResolved: 0, ambiguousFailed: 0, deferred: 0, failed: 0 };
    try {
      let rows = [];
      try {
        rows = await this.supabase.claimOutboxSweep(
          [...OUTBOX_SWEEP_STATES],
          this.claimLimit,
          this.claimLeaseSeconds,
        );
      } catch (error) {
        this.bump("outboxSweepFailures");
        this.telemetry.warn(TELEMETRY_EVENTS.OUTBOX_SWEEP_FAILED, {
          reason: error instanceof Error ? error.name : "claim_failed",
        });
        return summary;
      }
      if (!Array.isArray(rows) || rows.length === 0) return summary;
      summary.claimed = rows.length;

      for (const row of rows) {
        const action = outboxSweepAction(row);
        try {
          // eslint-disable-next-line no-await-in-loop
          const handled = await this.handleRow(row, action, summary);
          if (handled === "skip") summary.deferred += 1;
        } catch (error) {
          summary.failed += 1;
          this.bump("outboxSweepFailures");
          this.telemetry.warn(TELEMETRY_EVENTS.OUTBOX_SWEEP_FAILED, {
            session_id: row?.session_id ?? null,
            outbox_id: row?.id ?? null,
            state: row?.status ?? null,
            reason: error instanceof Error ? error.name : "row_failed",
          });
        }
      }

      if (summary.persisted + summary.ambiguousResolved + summary.ambiguousFailed > 0) {
        this.telemetry.info(TELEMETRY_EVENTS.RECONCILIATION_DONE, {
          count: summary.claimed,
          state: "swept",
        });
        this.bump("outboxReconciled", summary.persisted + summary.ambiguousResolved);
      }
      return summary;
    } finally {
      this.running = false;
    }
  }

  async handleRow(row, action, summary) {
    const sessionId = row?.session_id;
    const outboxId = row?.id;

    if (action === "mark_ambiguous") {
      // Pending stale: o desfecho do disparo é desconhecido. Nunca marcar
      // como failed (a mensagem pode ter saído) nem reenviar.
      const advanced = await this.supabase.advanceOutboxSend(outboxId, ["pending"], "ambiguous", {
        lastError: "dispatch_state_unknown_after_registration",
      });
      this.bump("outboxMarkedAmbiguous");
      this.telemetry.warn(TELEMETRY_EVENTS.OUTBOX_MARKED_AMBIGUOUS, {
        session_id: sessionId,
        outbox_id: outboxId,
        jid: row?.remote_jid ?? null,
        state: "ambiguous",
        reason: advanced?.ok === false ? "stale_claim" : "stale_pending",
      });
      return advanced?.ok === false ? "skip" : "handled";
    }

    if (action === "replay_persistence") {
      const event = buildPersistEvent(row?.payload ?? {}, row?.remote_jid);
      // A coluna external_message_id (preenchida na transição para `sent`) é
      // a fonte de verdade da deduplicação; o payload enriquecido confirma.
      const externalMessageId = row?.external_message_id ?? event.external_message_id ?? null;
      if (!externalMessageId) {
        // Sem external_message_id não há como deduplicar a replay: mantém em
        // persist_pending com backoff até o payload ser enriquecido (nunca
        // inventa um ID, que criaria mensagem duplicada).
        await this.supabase.advanceOutboxSend(outboxId, [row.status], "persist_pending", {
          lastError: "missing_external_message_id",
          nextAttemptAfterSeconds: 60,
        });
        return "skip";
      }
      await this.supabase.ingest(sessionId, { ...event, external_message_id: externalMessageId });
      await this.supabase.advanceOutboxSend(outboxId, [row.status], "completed");
      summary.persisted += 1;
      this.telemetry.info(TELEMETRY_EVENTS.OUTBOX_PERSISTED, {
        session_id: sessionId,
        outbox_id: outboxId,
        message_id: event.external_message_id,
        jid: row?.remote_jid ?? null,
        state: "completed",
        source: "outbox_reconciliation",
      });
      return "handled";
    }

    if (action === "resolve_ambiguous") {
      const requestedAt = Date.parse(row?.payload?.requestedAt ?? "");
      const ageMs = Number.isFinite(requestedAt) ? this.now() - requestedAt : Number.POSITIVE_INFINITY;
      const echoFound = Number.isFinite(requestedAt)
        ? await this.supabase.findOutboundSendEcho(
            sessionId,
            row?.remote_jid,
            new Date(requestedAt - ECHO_WINDOW_BACKDATE_MS).toISOString(),
            new Date(this.now()).toISOString(),
            typeof row?.payload?.text === "string" ? row.payload.text : null,
          )
        : false;
      const outcome = resolveAmbiguousOutcome({
        ageMs: Number.isFinite(ageMs) ? ageMs : 0,
        graceMs: this.graceMs,
        echoFound,
      });
      if (outcome === "retry_later") {
        return "skip";
      }
      if (outcome === "completed") {
        await this.supabase.advanceOutboxSend(outboxId, ["ambiguous"], "completed", {
          lastError: null,
        });
        summary.ambiguousResolved += 1;
        this.telemetry.info(TELEMETRY_EVENTS.OUTBOX_AMBIGUOUS_RESOLVED, {
          session_id: sessionId,
          outbox_id: outboxId,
          jid: row?.remote_jid ?? null,
          state: "completed",
          reason: "echo_found_in_history",
        });
        return "handled";
      }
      // failed: sem eco dentro da carência. O reenvio MANUAL volta a ser
      // seguro (register_message_outbox reativa a chave); o automático
      // continua proibido.
      await this.supabase.advanceOutboxSend(outboxId, ["ambiguous"], "failed", {
        lastError: "ambiguous_unresolved_no_echo",
      });
      summary.ambiguousFailed += 1;
      this.telemetry.warn(TELEMETRY_EVENTS.OUTBOX_AMBIGUOUS_RESOLVED, {
        session_id: sessionId,
        outbox_id: outboxId,
        jid: row?.remote_jid ?? null,
        state: "failed",
        reason: "ambiguous_unresolved_no_echo",
      });
      return "handled";
    }

    return "skip";
  }
}