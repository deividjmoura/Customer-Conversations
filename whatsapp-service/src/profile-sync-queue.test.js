// Testes da fila rate-limited de sincronização de perfis (Frente 2) e do
// reconciliador do outbox (Frente 5). Baileys/Supabase são 100% simulados.
import test from "node:test";
import assert from "node:assert/strict";
import { ProfileSyncQueue } from "./profile-sync-queue.js";
import {
  OutboxReconciler,
  buildPersistEvent,
} from "./outbox-worker.js";

const silentLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return silentLogger;
  },
};

function metrics() {
  return { outboxReconciled: 0, outboxMarkedAmbiguous: 0, outboxSweepFailures: 0 };
}

test("ProfileSyncQueue processa um lote inteiro sem teto (Cenário 3 na fila)", async () => {
  let calls = 0;
  const queue = new ProfileSyncQueue({
    concurrency: 5,
    pacingMs: 0,
    logger: silentLogger,
    worker: async () => {
      calls += 1;
      return true;
    },
  });
  const entries = Array.from({ length: 150 }, (_, index) => ({
    key: `contact-${index}`,
    customer_phone: `55479${String(index).padStart(6, "0")}`,
  }));
  assert.equal(queue.enqueueAll(entries), 150);
  await queue.drain();
  await queue.stop();
  assert.equal(calls, 150, "as 150 entradas do lote devem ser processadas");
  const stats = queue.snapshot();
  assert.equal(stats.completed, 150);
  assert.equal(stats.failed, 0);
  assert.equal(stats.pending, 0);
});

test("ProfileSyncQueue deduplica por chave e conta overflow", async () => {
  const queue = new ProfileSyncQueue({
    concurrency: 5,
    pacingMs: 0,
    logger: silentLogger,
    worker: async () => true,
    maxEntries: 2,
  });
  assert.equal(queue.enqueue({ key: "a" }), true);
  assert.equal(queue.enqueue({ key: "a" }), false, "chave duplicada não entra");
  assert.equal(queue.enqueue({ key: "b" }), true);
  assert.equal(queue.enqueue({ key: "c" }), false, "limite de entradas deve recusar");
  const stats = queue.snapshot();
  assert.equal(stats.duplicates, 1);
  assert.equal(stats.droppedOverflow, 1);
  assert.equal(queue.pendingCount(), 2);
  await queue.drain();
  await queue.stop();
  assert.equal(queue.pendingCount(), 0);
});

test("ProfileSyncQueue: worker retornando false agenda retry até esgotar", async () => {
  let attempts = 0;
  const queue = new ProfileSyncQueue({
    concurrency: 5,
    pacingMs: 0,
    maxAttempts: 2,
    retryDelayMs: 0,
    logger: silentLogger,
    worker: async () => {
      attempts += 1;
      return false;
    },
  });
  queue.enqueue({ key: "x" });
  await queue.drain(); // attempt 1
  await new Promise((resolve) => setTimeout(resolve, 20));
  await queue.drain(); // attempt 2 esgota
  await queue.stop();
  assert.equal(attempts, 2);
  assert.equal(queue.snapshot().failed, 1);
  assert.equal(queue.pendingCount(), 0);
});

test("buildPersistEvent prioriza o payload registrado no outbox", () => {
  const event = buildPersistEvent(
    { event: { external_message_id: "EVT-1", direction: "outbound", message_type: "text", content: "olá" } },
    "5547999999999@s.whatsapp.net",
  );
  assert.deepEqual(event, {
    external_message_id: "EVT-1",
    direction: "outbound",
    message_type: "text",
    content: "olá",
    source: "live",
  });

  // Payload sem a chave `event` sintetiza um envio outbound defensivamente.
  const synthesized = buildPersistEvent({ text: "olá mundo" }, "5547999999999@s.whatsapp.net");
  assert.equal(synthesized.direction, "outbound");
  assert.equal(synthesized.content, "olá mundo");
  assert.equal(synthesized.external_message_id, null);
  assert.equal(synthesized.source, "live");

  // Payload ausente não lança: cai no fallback (sem content), e a ausência
  // de external_message_id faz o worker adiar em vez de inventar identidade.
  assert.doesNotThrow(() => buildPersistEvent(null, "jid@s.whatsapp.net"));
  assert.equal(buildPersistEvent(null, "jid@s.whatsapp.net").external_message_id, null);
});

const FIXED_NOW = 1_700_000_000_000;

test("OutboxReconciler: persist_pending é re-executado sem reenvio (Cenário 1)", async () => {
  let ingestCalls = 0;
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-1",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "persist_pending",
          payload: {
            requestedAt: new Date(FIXED_NOW).toISOString(),
            text: "olá",
            event: {
              external_message_id: "MSG-OUT-1",
              direction: "outbound",
              message_type: "text",
              content: "olá",
            },
          },
          external_message_id: "MSG-OUT-1",
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async ingest(sessionId, event) {
      ingestCalls += 1;
      assert.equal(sessionId, "sess-1");
      // A coluna external_message_id do outbox é a fonte de verdade da
      // deduplicação e é sempre propagada para o replay.
      assert.equal(event.external_message_id, "MSG-OUT-1");
      assert.equal(event.content, "olá");
      return { message_id: "msg-1", deduplicated: false };
    },
    async advanceOutboxSend(outboxId, expected, status) {
      assert.equal(outboxId, "outbox-1");
      assert.deepEqual(expected, ["persist_pending"]);
      assert.equal(status, "completed");
      return { ok: true, status };
    },
    // O reconciliador NUNCA deve consultar/disparar o socket: se a linha
    // alcançasse o caminho de envio, este spy denuncia.
    sendMessage: () => {
      throw new Error("reconciliador nunca deve reenviar");
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: metrics(),
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.claimed, 1);
  assert.equal(summary.persisted, 1);
  assert.equal(ingestCalls, 1, "a persistência é reexecutada exatamente uma vez");
});

test("OutboxReconciler: ambíguo com eco confirmado vira completed", async () => {
  const advances = [];
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-2",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "ambiguous",
          payload: { text: "olá", requestedAt: new Date(FIXED_NOW - 10_000).toISOString() },
          external_message_id: null,
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async findOutboundSendEcho() {
      return true;
    },
    async advanceOutboxSend(outboxId, expected, status) {
      advances.push({ outboxId, expected, status });
      return { ok: true, status };
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: metrics(),
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.ambiguousResolved, 1);
  assert.deepEqual(advances, [
    { outboxId: "outbox-2", expected: ["ambiguous"], status: "completed" },
  ]);
});

test("OutboxReconciler: ambíguo sem eco após a carência vira failed (nunca reenviado)", async () => {
  const advances = [];
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-3",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "ambiguous",
          payload: {
            text: "olá",
            requestedAt: new Date(FIXED_NOW - 1_200_000).toISOString(),
          },
          external_message_id: null,
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async findOutboundSendEcho() {
      return false;
    },
    async advanceOutboxSend(outboxId, expected, status, options) {
      advances.push({ outboxId, expected, status, lastError: options?.lastError ?? null });
      return { ok: true, status };
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: metrics(),
    graceMs: 600_000,
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.ambiguousFailed, 1);
  assert.deepEqual(advances, [
    {
      outboxId: "outbox-3",
      expected: ["ambiguous"],
      status: "failed",
      lastError: "ambiguous_unresolved_no_echo",
    },
  ]);
});

test("OutboxReconciler: ambíguo dentro da carência sem eco é adiado", async () => {
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-4",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "ambiguous",
          payload: { text: "olá", requestedAt: new Date(FIXED_NOW - 10_000).toISOString() },
          external_message_id: null,
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async findOutboundSendEcho() {
      return false;
    },
    async advanceOutboxSend() {
      throw new Error("não deve avançar ainda");
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: metrics(),
    graceMs: 600_000,
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.deferred, 1);
  assert.equal(summary.ambiguousResolved, 0);
  assert.equal(summary.ambiguousFailed, 0);
  assert.equal(summary.failed, 0);
});

test("OutboxReconciler: pendência vencida (crash no meio do envio) vira ambiguous", async () => {
  const advances = [];
  const counters = metrics();
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-5",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "pending",
          payload: { text: "olá" },
          external_message_id: null,
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async advanceOutboxSend(outboxId, expected, status) {
      advances.push({ outboxId, expected, status });
      return { ok: true, status };
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: counters,
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.claimed, 1);
  assert.equal(counters.outboxMarkedAmbiguous, 1);
  assert.deepEqual(advances, [
    { outboxId: "outbox-5", expected: ["pending"], status: "ambiguous" },
  ]);
});

test("OutboxReconciler: sem external_message_id o replay é adiado, nunca inventado", async () => {
  const supabase = {
    async claimOutboxSweep() {
      return [
        {
          id: "outbox-6",
          session_id: "sess-1",
          remote_jid: "5547999999999@s.whatsapp.net",
          status: "persist_pending",
          payload: { requestedAt: new Date(FIXED_NOW).toISOString(), text: "olá" },
          external_message_id: null,
          attempts: 1,
          last_error: null,
          next_attempt_at: 0,
        },
      ];
    },
    async ingest() {
      throw new Error("não deve persistir sem chave de deduplicação");
    },
    async advanceOutboxSend(outboxId, expected, status, options) {
      assert.equal(outboxId, "outbox-6");
      assert.deepEqual(expected, ["persist_pending"]);
      assert.equal(status, "persist_pending");
      assert.equal(options?.lastError, "missing_external_message_id");
      assert.ok(options?.nextAttemptAfterSeconds > 0, "replay sem chave deve ter backoff");
      return { ok: true, status };
    },
  };
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: metrics(),
    now: () => FIXED_NOW,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.persisted, 0);
  assert.equal(summary.deferred, 1);
});

test("OutboxReconciler: falha do sweep é contada e não derruba o worker", async () => {
  const supabase = {
    async claimOutboxSweep() {
      throw new Error("supabase 500");
    },
  };
  const counters = metrics();
  const reconciler = new OutboxReconciler({
    supabase,
    logger: silentLogger,
    metrics: counters,
  });
  const summary = await reconciler.reconcileOnce();
  assert.equal(summary.failed, 0);
  assert.equal(counters.outboxSweepFailures, 1);
});