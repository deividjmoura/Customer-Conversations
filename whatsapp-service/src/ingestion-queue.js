// Fila durável de ingestão (write-ahead log em disco).
//
// Substitui o descarte silencioso que existia quando `supabase.ingest()`
// falhava: cada evento normalizado cujo primeiro attempt de persistência
// falhou é gravado em JSONL atômico no diretório de estado do serviço. A
// fila sobrevive a restart do processo e a quedas prolongadas do Supabase —
// exatamente os cenários em que mensagens seriam perdidas.
//
// Idempotência estrita: a chave da fila é
// `(sessionId, remoteJid, externalMessageId)`; re-enfileirar o mesmo evento
// atualiza o payload sem duplicar a entrada. A gravação final no banco é
// igualmente idempotente (unique (conversation_id, external_message_id) +
// ON CONFLICT DO NOTHING na RPC), e o espelho durável em
// public.ingestion_queue (migration 0032) registra o estado para operação.
//
// Dead letter: após `maxAttempts` frustrados, a entrada sai da fila ativa e
// vai para um arquivo de dead letter com motivo explícito — nunca some em
// silêncio.

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const WAL_FILE = "ingestion-wal.jsonl";
const DEAD_LETTER_FILE = "ingestion-dead-letter.jsonl";
const DEFAULT_MAX_ATTEMPTS = 8;
const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_DEAD_LETTER_CAP = 500;
const FLUSH_DEBOUNCE_MS = 250;
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 2 * 60 * 1000;

export function ingestionRetryDelayMs(attempts, random = Math.random) {
  const exponent = Math.max(0, Math.min(20, Math.trunc(Number(attempts) || 1) - 1));
  const base = Math.min(RETRY_BASE_MS * 2 ** exponent, RETRY_MAX_MS);
  const jitter = 0.8 + Math.max(0, Math.min(1, random())) * 0.4;
  return Math.min(RETRY_MAX_MS, Math.round(base * jitter));
}

export function ingestionEntryKey({ sessionId, remoteJid, externalMessageId }) {
  return `${sessionId}|${remoteJid}|${externalMessageId}`;
}

function serializeEntry(entry) {
  return JSON.stringify({
    key: entry.key,
    sessionId: entry.sessionId,
    remoteJid: entry.remoteJid,
    externalMessageId: entry.externalMessageId,
    source: entry.source,
    event: entry.event,
    attempts: entry.attempts,
    lastError: entry.lastError ?? null,
    firstFailedAt: entry.firstFailedAt,
    nextAttemptAt: entry.nextAttemptAt,
  });
}

function parseEntry(line) {
  const value = JSON.parse(line);
  if (
    !value ||
    typeof value.key !== "string" ||
    typeof value.sessionId !== "string" ||
    typeof value.remoteJid !== "string" ||
    typeof value.externalMessageId !== "string" ||
    !value.event ||
    typeof value.event !== "object"
  ) {
    return null;
  }
  return {
    key: value.key,
    sessionId: value.sessionId,
    remoteJid: value.remoteJid,
    externalMessageId: value.externalMessageId,
    source: value.source === "history" ? "history" : "live",
    event: value.event,
    attempts: Number.isSafeInteger(value.attempts) && value.attempts >= 0 ? value.attempts : 0,
    lastError: typeof value.lastError === "string" ? value.lastError.slice(0, 500) : null,
    firstFailedAt: typeof value.firstFailedAt === "string" ? value.firstFailedAt : null,
    nextAttemptAt: Number.isSafeInteger(value.nextAttemptAt) ? value.nextAttemptAt : 0,
  };
}

export class DurableIngestionQueue {
  constructor({
    stateDir,
    fsOps = { readFile, writeFile, mkdir, rm, rename },
    logger,
    now = () => Date.now(),
    random = Math.random,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    deadLetterCap = DEFAULT_DEAD_LETTER_CAP,
    onRecovered = null,
    onDiscarded = null,
  }) {
    if (typeof stateDir !== "string" || !stateDir.trim()) {
      throw new Error("DurableIngestionQueue requer stateDir");
    }
    this.stateDir = stateDir;
    this.fsOps = fsOps;
    this.logger = logger;
    this.now = now;
    this.random = random;
    this.maxAttempts = maxAttempts;
    this.maxEntries = maxEntries;
    this.deadLetterCap = deadLetterCap;
    this.onRecovered = onRecovered;
    this.onDiscarded = onDiscarded;

    this.entries = new Map();
    this.loaded = false;
    this.flushPromise = null;
    this.flushTimer = null;
    this.dirty = false;
    this.corruptLinesSkipped = 0;
    this.droppedOverflow = 0;
  }

  walPath() {
    return join(this.stateDir, WAL_FILE);
  }

  deadLetterPath() {
    return join(this.stateDir, DEAD_LETTER_FILE);
  }

  /** Carrega o WAL. Linhas corrompidas são ignoradas com contagem explícita. */
  async load() {
    if (this.loaded) return this;
    this.loaded = true;
    let raw;
    try {
      raw = await this.fsOps.readFile(this.walPath(), "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") {
        this.logger?.warn?.("Could not read the ingestion WAL; starting empty.", {});
      }
      return this;
    }
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = parseEntry(trimmed);
        if (entry) this.entries.set(entry.key, entry);
        else this.corruptLinesSkipped += 1;
      } catch {
        this.corruptLinesSkipped += 1;
      }
    }
    if (this.corruptLinesSkipped > 0) {
      this.logger?.warn?.("Ignored corrupted ingestion WAL lines.", {
        lines: this.corruptLinesSkipped,
      });
    }
    return this;
  }

  /**
   * Enfileira um evento com falha de persistência. Re-enfileirar a mesma
   * identidade atualiza payload/erro sem resetar o backoff já agendado e
   * nunca duplica a entrada (idempotência estrita pela chave).
   */
  async enqueue({ sessionId, remoteJid, externalMessageId, source, event, lastError }) {
    await this.load();
    if (
      typeof sessionId !== "string" ||
      typeof remoteJid !== "string" ||
      typeof externalMessageId !== "string" ||
      !event ||
      typeof event !== "object"
    ) {
      throw new Error("entrada de ingestão inválida");
    }
    const key = ingestionEntryKey({ sessionId, remoteJid, externalMessageId });
    const existing = this.entries.get(key);
    if (existing) {
      existing.event = event;
      // A entrada mais recente é autoritativa: payload e origem são
      // atualizados juntos para o replay não divergir do último evento.
      existing.source = source === "history" ? "history" : "live";
      existing.lastError = typeof lastError === "string" ? lastError.slice(0, 500) : existing.lastError;
      this.scheduleFlush();
      return { queued: false, duplicate: true };
    }
    if (this.entries.size >= this.maxEntries) {
      // Overflow: mantém as entradas mais antigas (já em backoff) e descarta
      // as novas com contagem explícita — nunca falha silenciosamente.
      this.droppedOverflow += 1;
      this.logger?.error?.("Ingestion WAL overflow; new entries dropped.", {
        dropped: this.droppedOverflow,
        maxEntries: this.maxEntries,
      });
      return { queued: false, duplicate: false, dropped: true };
    }
    const nowMs = this.now();
    this.entries.set(key, {
      key,
      sessionId,
      remoteJid,
      externalMessageId,
      source: source === "history" ? "history" : "live",
      event,
      attempts: 0,
      lastError: typeof lastError === "string" ? lastError.slice(0, 500) : null,
      firstFailedAt: new Date(nowMs).toISOString(),
      nextAttemptAt: nowMs,
    });
    this.scheduleFlush();
    return { queued: true, duplicate: false };
  }

  /** Entradas prontas para um novo attempt (nextAttemptAt vencido). */
  listReady(limit = 25) {
    const nowMs = this.now();
    const ready = [];
    for (const entry of this.entries.values()) {
      if (entry.nextAttemptAt <= nowMs) ready.push(entry);
      if (ready.length >= limit) break;
    }
    return ready;
  }

  /** Agenda o próximo attempt com backoff exponencial + jitter. */
  schedule(key, { lastError = null } = {}) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.attempts += 1;
    entry.lastError = typeof lastError === "string" ? lastError.slice(0, 500) : entry.lastError;
    entry.nextAttemptAt = this.now() + ingestionRetryDelayMs(entry.attempts, this.random);
    if (entry.attempts >= this.maxAttempts) {
      this.deadLetter(key, "max_attempts_exceeded");
      return false;
    }
    this.scheduleFlush();
    return true;
  }

  /** Remove uma entrada concluída com sucesso. */
  remove(key) {
    const entry = this.entries.get(key);
    const removed = this.entries.delete(key);
    if (removed) {
      this.onRecovered?.(entry);
      this.scheduleFlush();
    }
    return removed;
  }

  /** Move para dead letter com motivo explícito (nunca descarta em silêncio). */
  deadLetter(key, reason) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.entries.delete(key);
    const record = {
      ...entry,
      discardedAt: new Date(this.now()).toISOString(),
      reason: typeof reason === "string" && reason ? reason.slice(0, 200) : "unspecified",
    };
    this.onDiscarded?.(record);
    this.appendDeadLetter(record);
    this.scheduleFlush();
    return record;
  }

  size() {
    return this.entries.size;
  }

  stats() {
    return {
      pending: this.entries.size,
      corruptLinesSkipped: this.corruptLinesSkipped,
      droppedOverflow: this.droppedOverflow,
    };
  }

  scheduleFlush() {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush().catch(() => {});
    }, FLUSH_DEBOUNCE_MS);
    this.flushTimer.unref?.();
  }

  /** Reescreve o WAL de forma atômica (tmp + rename). */
  async flush() {
    if (this.flushPromise) return this.flushPromise;
    if (!this.dirty && this.entries.size === 0) return undefined;
    this.dirty = false;
    this.flushPromise = (async () => {
      try {
        await this.fsOps.mkdir(this.stateDir, { recursive: true });
        const body = [...this.entries.values()].map(serializeEntry).join("\n");
        const tmpPath = `${this.walPath()}.tmp`;
        await this.fsOps.writeFile(tmpPath, body ? `${body}\n` : "", "utf8");
        await this.fsOps.rename(tmpPath, this.walPath());
      } catch (error) {
        // Falha de disco não pode derrubar o runtime: a fila continua em
        // memória e o próximo flush reescreve o arquivo inteiro.
        this.dirty = true;
        this.logger?.warn?.("Could not persist the ingestion WAL.", {
          errorName: error instanceof Error ? error.name : typeof error,
        });
      } finally {
        this.flushPromise = null;
      }
    })();
    return this.flushPromise;
  }

  async appendDeadLetter(record) {
    try {
      await this.fsOps.mkdir(this.stateDir, { recursive: true });
      let existing = [];
      try {
        const raw = await this.fsOps.readFile(this.deadLetterPath(), "utf8");
        existing = raw.split("\n").filter((line) => line.trim());
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      const next = [...existing, JSON.stringify(record)];
      const trimmed = next.length > this.deadLetterCap
        ? next.slice(next.length - this.deadLetterCap)
        : next;
      const tmpPath = `${this.deadLetterPath()}.tmp`;
      await this.fsOps.writeFile(tmpPath, `${trimmed.join("\n")}\n`, "utf8");
      await this.fsOps.rename(tmpPath, this.deadLetterPath());
    } catch {
      this.logger?.warn?.("Could not persist the ingestion dead letter.", {});
    }
  }

  async close() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
  }
}

/**
 * Reidrata a fila a partir do espelho durável no banco (linhas pendentes de
 * public.ingestion_queue). Chamar no boot: eventos que o serviço não
 * conseguiu enfileirar localmente voltam a ser processados.
 */
export async function rehydrateIngestionQueue(queue, { listPending, logger }) {
  if (typeof listPending !== "function") return 0;
  let rows = [];
  try {
    rows = await listPending(500);
  } catch {
    logger?.warn?.("Could not list pending ingestion retries for rehydration.", {});
    return 0;
  }
  if (!Array.isArray(rows)) return 0;
  let rehydrated = 0;
  for (const row of rows) {
    try {
      const result = await queue.enqueue({
        sessionId: row.session_id,
        remoteJid: row.remote_jid,
        externalMessageId: row.external_message_id,
        source: row.source,
        event: row.payload,
        lastError: row.last_error ?? "rehydrated_from_database",
      });
      if (result.queued) rehydrated += 1;
    } catch {
      // Linha individual inválida não pode travar a reidratação.
    }
  }
  if (rehydrated > 0) {
    logger?.info?.("Rehydrated ingestion retries from the durable queue.", {
      entries: rehydrated,
    });
  }
  return rehydrated;
}