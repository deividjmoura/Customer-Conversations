// Fila assíncrona com controle de concorrência para a sincronização de
// nomes/fotos de perfil (profilePictureUrl).
//
// Substitui o gargalo hardcoded `entries.slice(0, 50)` do syncContacts:
// TODOS os contatos de um lote de histórico entram na fila, processados com
// concorrência limitada (padrão 5), pacing entre disparos (padrão 150ms) e
// retentativa com limite explícito. A fila é resiliente por construção:
//
//   * deduplicação por chave (conexão + telefone) — eventos repetidos do
//     histórico não multiplicam consultas ao WhatsApp;
//   * overflow com descarte contados (nunca cresce sem limite);
//   * falha de um contato nunca afeta os demais (fallback seguro: o nome
//     já foi sincronizado pela RPC de nomes; a foto é enriquecimento);
//   * o banco decide a precedência (nome manual intocável, avatar nunca
//     apagado por NULL — migration 0033), então reprocessar é seguro.

const DEFAULT_CONCURRENCY = 5;
const DEFAULT_PACING_MS = 150;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 5_000;
const DEFAULT_MAX_ENTRIES = 5_000;
const DEFAULT_TICK_MS = 500;

export class ProfileSyncQueue {
  constructor({
    worker,
    concurrency = DEFAULT_CONCURRENCY,
    pacingMs = DEFAULT_PACING_MS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    tickMs = DEFAULT_TICK_MS,
    logger = null,
    now = () => Date.now(),
  }) {
    if (typeof worker !== "function") {
      throw new Error("ProfileSyncQueue requer um worker");
    }
    this.worker = worker;
    this.concurrency = Math.max(1, Math.trunc(concurrency) || DEFAULT_CONCURRENCY);
    this.pacingMs = Math.max(0, pacingMs);
    this.maxAttempts = Math.max(1, maxAttempts);
    this.retryDelayMs = Math.max(0, retryDelayMs);
    this.maxEntries = maxEntries;
    this.logger = logger;
    this.now = now;

    this.queue = [];
    this.byKey = new Map();
    this.active = 0;
    this.lastStartAt = 0;
    this.stopped = false;
    this.droppedOverflow = 0;
    this.stats = { enqueued: 0, duplicates: 0, completed: 0, failed: 0, retried: 0 };

    this.timer = setInterval(() => this.pump(), tickMs);
    this.timer.unref?.();
  }

  /**
   * Entra na fila. `entry` precisa de `key` única (deduplicação) e é
   * entregue ao worker. Retornar `false` do worker marca o item para uma
   * retentativa; rejeição também. Esgotadas as tentativas, o item é
   * descartado com contagem (fallback seguro: enriquecimento opcional).
   */
  enqueue(entry) {
    if (this.stopped || !entry || typeof entry.key !== "string") return false;
    if (this.byKey.has(entry.key)) {
      this.stats.duplicates += 1;
      return false;
    }
    if (this.queue.length + this.active >= this.maxEntries) {
      this.droppedOverflow += 1;
      this.stats.failed += 1;
      this.logger?.warn?.("Profile sync queue overflow; entry dropped.", {
        dropped: this.droppedOverflow,
      });
      return false;
    }
    const item = { ...entry, attempts: 0, nextAttemptAt: this.now() };
    this.queue.push(item);
    this.byKey.set(entry.key, item);
    this.stats.enqueued += 1;
    return true;
  }

  enqueueAll(entries) {
    let accepted = 0;
    for (const entry of entries ?? []) {
      if (this.enqueue(entry)) accepted += 1;
    }
    return accepted;
  }

  /** Dispara tarefas respeitando concorrência e pacing. */
  pump() {
    if (this.stopped) return;
    while (this.active < this.concurrency && this.queue.length > 0) {
      const nowMs = this.now();
      const index = this.queue.findIndex((item) => item.nextAttemptAt <= nowMs);
      if (index === -1) return;
      if (nowMs - this.lastStartAt < this.pacingMs && this.active > 0) return;
      const item = this.queue.splice(index, 1)[0];
      this.active += 1;
      this.lastStartAt = nowMs;
      void this.runItem(item);
    }
  }

  async runItem(item) {
    try {
      const result = await this.worker(item);
      if (result === false) {
        this.retryOrDrop(item, "worker_declined");
      } else {
        this.settle(item);
        this.stats.completed += 1;
      }
    } catch (error) {
      this.retryOrDrop(item, error instanceof Error ? error.message : "worker_error");
    } finally {
      this.active -= 1;
      this.pump();
    }
  }

  retryOrDrop(item, reason) {
    item.attempts += 1;
    if (item.attempts >= this.maxAttempts) {
      this.byKey.delete(item.key);
      this.stats.failed += 1;
      this.logger?.debug?.("Profile sync entry dropped after exhausting retries.", {
        key: item.key,
        attempts: item.attempts,
        reason: String(reason).slice(0, 120),
      });
      return;
    }
    this.stats.retried += 1;
    item.nextAttemptAt = this.now() + this.retryDelayMs;
    this.queue.push(item);
  }

  settle(item) {
    this.byKey.delete(item.key);
  }

  /** Total ainda não concluído (fila + em execução). */
  pendingCount() {
    return this.queue.length + this.active;
  }

  /**
   * Drena a fila e aguarda as tarefas em execução concluírem. Uso: testes
   * determinísticos e desligamento controlado do processo. Items em backoff
   * de retry vencem via `now()` injetado (ou em tempo real com o padrão).
   */
  async drain({ timeoutMs = 5_000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while ((this.queue.length > 0 || this.active > 0) && Date.now() < deadline) {
      this.pump();
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }

  snapshot() {
    return { ...this.stats, pending: this.pendingCount(), droppedOverflow: this.droppedOverflow };
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }
}