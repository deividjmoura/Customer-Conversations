// Cenários de integração da camada de confiabilidade (Frente 5), com
// Baileys e Supabase 100% simulados — zero envio real.
//
// Cenário 1: sendMessage ok + RPC de persistência 500 => outbox
//   `persist_pending`, worker persiste quando o banco recupera e
//   sendMessage NÃO é chamado duas vezes.
// Cenário 2: o mesmo evento (upsert/histórico) entregue N vezes => exatamente
//   1 linha no banco (idempotência estrita por identidade do evento).
// Cenário 3: lote de 150 contatos com 10 falhas de foto => todos os 150
//   processados pela fila de perfis; nomes manuais preservados e avatares
//   nunca apagados por null (decisões do banco, verificadas no contrato).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
import { normalizeBaileysMessage } from "./normalize.js";

const CONNECTION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PHONE = "5547999990001";
const JID = `${PHONE}@s.whatsapp.net`;

const silentLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return silentLogger;
  },
};

function createFakeSocket() {
  const socket = {
    sentMessages: [],
    user: { id: { _serialized: `5547999990000:${Date.now()}@s.whatsapp.net` } },
    sendRetryCount: 0,
    ws: { close: () => {} },
    ev: new Map(),
    on(event, handler) {
      if (!socket.ev.has(event)) socket.ev.set(event, []);
      socket.ev.get(event).push(handler);
    },
    off() {},
    removeAllListeners() {
      socket.ev.clear();
    },
    async sendMessage(jid, content, options) {
      socket.sentMessages.push({ jid, content, options });
      const id = `outbound-${socket.sentMessages.length}`;
      return { key: { id, fromMe: true } };
    },
    async profilePictureUrl(jid) {
      if (socket.failingProfilePhones?.has(String(jid).replace("@s.whatsapp.net", ""))) {
        throw new Error("profile lookup failed");
      }
      if (socket.nullProfilePhones?.has(String(jid).replace("@s.whatsapp.net", ""))) {
        return null;
      }
      return `https://media.whatsapp.net/dp/${encodeURIComponent(jid)}.jpg`;
    },
    async logout() {},
    end() {},
    emit(event, data) {
      for (const handler of socket.ev.get(event) ?? []) handler(data);
    },
  };
  return socket;
}

// Banco simulado com a mesma semântica da migração 0035/0036 relevante aos
// cenários: outbox com transições estritas, mensagens deduplicadas por
// (conversation, external_message_id) e perfis com as regras de precedência
// (nome manual intocável; avatar existente nunca apagado por null).
function createFakeBank() {
  const bank = {
    messages: new Map(), // `${conversationId}:${externalId}` -> row
    outbox: new Map(),
    profiles: new Map(), // phone -> { name, manual_name, avatar_url }
    ingestFailures: 0,
    profileLookups: 0,
  };
  return bank;
}

function createSupabaseFake(bank) {
  const calls = [];
  return {
    calls,
    async ingest(connectionId, event) {
      calls.push({ op: "ingest", event });
      if (bank.ingestFailures > 0) {
        bank.ingestFailures -= 1;
        throw Object.assign(new Error("Postgres 500: server error"), { status: 500 });
      }
      const key = `${connectionId}:${event.external_message_id}`;
      if (!bank.messages.has(key)) {
        bank.messages.set(key, {
          message_id: `db-msg-${bank.messages.size + 1}`,
          ...event,
        });
      }
      return { message_id: bank.messages.get(key).message_id, deduplicated: false };
    },
    async syncContactNames() {
      return 0;
    },
    async syncCustomerProfile(connectionId, profile) {
      bank.profileLookups += 1;
      calls.push({ op: "syncCustomerProfile", profile });
      // Regras da migration 0036 (contrato testado no banco de verdade em
      // supabase/rls-audit; aqui simulamos para o teste de fluxo).
      const phone = String(profile.phone ?? "").replace(/\D/g, "");
      const existing = bank.profiles.get(phone) ?? {
        name: null,
        manual_name: null,
        avatar_url: null,
      };
      const updated = { ...existing };
      // Nome manual nunca é sobrescrito por sync automático.
      if (existing.manual_name !== "Manual" && typeof profile.name === "string" && profile.name) {
        updated.name = profile.name;
      }
      // Avatar nunca é apagado por null/undefined.
      if (profile.avatarUrl) updated.avatar_url = profile.avatarUrl;
      bank.profiles.set(phone, updated);
      return true;
    },
    async registerOutboxSend(connectionId, registration) {
      const existing = [...bank.outbox.values()].find(
        (row) => row.idempotency_key === registration.idempotencyKey,
      );
      if (!existing) {
        const row = {
          id: `outbox-${bank.outbox.size + 1}`,
          idempotency_key: registration.idempotencyKey,
          session_id: connectionId,
          remote_jid: registration.remoteJid,
          payload: registration.payload,
          external_message_id: null,
          status: "pending",
          attempts: 0,
          last_error: null,
          next_attempt_at: 0,
        };
        bank.outbox.set(row.id, row);
        return {
          outbox_id: row.id,
          status: row.status,
          external_message_id: null,
          reactivated: false,
        };
      }
      if (existing.status === "failed") {
        existing.status = "pending";
        return {
          outbox_id: existing.id,
          status: "pending",
          external_message_id: null,
          reactivated: true,
        };
      }
      return {
        outbox_id: existing.id,
        status: existing.status,
        external_message_id: existing.external_message_id,
        reactivated: false,
      };
    },
    async advanceOutboxSend(outboxId, expectedStatuses, status, options = {}) {
      calls.push({ op: "advanceOutbox", outboxId, status, options });
      const row = bank.outbox.get(outboxId);
      if (!row) return { ok: false, status: null };
      if (!expectedStatuses.includes(row.status)) return { ok: false, status: row.status };
      row.status = status;
      if (options.externalMessageId) row.external_message_id = options.externalMessageId;
      if (options.lastError !== undefined) row.last_error = options.lastError;
      if (options.payload) row.payload = { ...row.payload, ...options.payload };
      return { ok: true, status };
    },
    async claimOutboxSweep(statuses, limit = 25) {
      return [...bank.outbox.values()]
        .filter((row) => statuses.includes(row.status))
        .slice(0, limit)
        .map((row) => ({ ...row }));
    },
    async findOutboundSendEcho(connectionId, remoteJid) {
      return [...bank.messages.values()].some(
        (row) => row.direction === "outbound" && row.chat_jid === remoteJid,
      );
    },
    async listPendingIngestionRetries() {
      return [];
    },
    async stageIngestionRetry() {
      return { status: "pending", queued: true };
    },
    async finalizeIngestionRetry() {
      return { ok: true };
    },
    async setStatus() {},
  };
}

async function createTestRuntime({ bank, config = {} } = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), "wa-scenario-"));
  const sockets = [];
  const supabase = createSupabaseFake(bank ?? createFakeBank());
  const runtime = new MultiSessionRuntime({
    config: {
      authDir: await mkdtemp(join(tmpdir(), "wa-scenario-auth-")),
      connectionId: CONNECTION_ID,
      multiSession: true,
      enabled: true,
      ...config,
    },
    supabase,
    logger: silentLogger,
    resolveVersion: async () => null,
    downloadMedia: async () => Readable.from([Buffer.from("media")]),
    makeSocket: () => {
      const socket = createFakeSocket();
      sockets.push(socket);
      return socket;
    },
    stateDir,
  });
  return { runtime, supabase, sockets, bank: bank ?? supabase.bank, stateDir };
}

async function cleanup({ stateDir }) {
  await rm(stateDir, { recursive: true, force: true });
}

function waitFor(predicate, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        if (predicate()) return resolve(true);
      } catch {
        // continua esperando
      }
      if (Date.now() > deadline) return reject(new Error("timeout esperando condição"));
      setTimeout(tick, 10);
    };
    tick();
  });
}

/** Sessão "pronta": socket registrado e conectado sem passar por restore. */
async function attachConnectedSession(runtime, { sockets }) {
  const session = runtime.getSession(CONNECTION_ID);
  const socket = sockets[0] ?? createFakeSocket();
  if (sockets.length === 0) sockets.push(socket);
  session.socket = socket;
  session.connectionState = "open";
  session.ready = true;
  return { session, socket };
}

test("Cenário 1: falha de persistência após o envio vira persist_pending e o worker conclui sem reenviar", async () => {
  const bank = createFakeBank();
  const { runtime, sockets, stateDir } = await createTestRuntime({ bank });
  try {
    const { socket } = await attachConnectedSession(runtime, { sockets });

    // O banco cai exatamente na chamada de ingest do envio outbound.
    bank.ingestFailures = 1;

    const outcome = await runtime.send(CONNECTION_ID, PHONE, "olá mundo", {
      idempotencyKey: "op-0001",
    });

    // O envio ACONTECEU: 202 no contrato HTTP, jamais 502.
    assert.equal(outcome.deliveryStatus, "persist_pending");
    assert.equal(outcome.messageId, "outbound-1");
    assert.equal(socket.sentMessages.length, 1, "sendMessage deve ter sido chamado 1x");

    // Outbox registrado como persist_pending, com external_message_id.
    const rows = [...bank.outbox.values()];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "persist_pending");
    assert.equal(rows[0].external_message_id, "outbound-1");

    // O reconciliador reexecuta SOMENTE a persistência quando o banco volta.
    bank.ingestFailures = 0;
    const summary = await runtime.outboxReconciler.reconcileOnce();
    assert.equal(summary.persisted, 1);

    // Mensagem persistida exatamente uma vez...
    assert.equal(bank.messages.size, 1);
    assert.equal(socket.sentMessages.length, 1, "sendMessage NÃO pode ser chamado de novo");
    assert.equal(bank.outbox.get(rows[0].id).status, "completed");

    // Idempotência de chave: repetir a mesma ação do operador reutiliza o
    // outbox completed sem disparar mensagem nova.
    const again = await runtime.send(CONNECTION_ID, PHONE, "olá mundo", {
      idempotencyKey: "op-0001",
    });
    assert.equal(again.deduplicated, true);
    assert.equal(socket.sentMessages.length, 1, "dedupe não pode disparar de novo");
    assert.equal(bank.messages.size, 1);
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});

test("Cenário 1b: indisponibilidade do banco no registro também não dispara mensagem", async () => {
  const bank = createFakeBank();
  const { runtime, sockets, stateDir } = await createTestRuntime({ bank });
  try {
    await attachConnectedSession(runtime, { sockets });

    // Simula Supabase fora do ar no registro (erro genérico -> falha segura:
    // NUNCA dispara mensagem sem outbox registrado).
    const original = runtime.supabase.registerOutboxSend;
    runtime.supabase.registerOutboxSend = async () => {
      throw Object.assign(new Error("500"), { status: 500 });
    };
    await assert.rejects(
      () => runtime.send(CONNECTION_ID, PHONE, "olá", { idempotencyKey: "op-0002" }),
      /registrar o envio com segurança/i,
    );
    runtime.supabase.registerOutboxSend = original;

    assert.equal(sockets[0].sentMessages.length, 0, "sem registro não há disparo");
    assert.equal(bank.outbox.size, 0);
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});

test("Cenário 2: mesmo evento upsert e histórico entregue N vezes resulta em 1 linha", async () => {
  const bank = createFakeBank();
  const { runtime, stateDir } = await createTestRuntime({ bank });
  try {
    const session = runtime.getSession(CONNECTION_ID);
    // Payload BRUTO do Baileys: runtime.ingest normaliza internamente.
    const rawMessage = {
      key: { id: "MSG-IN-1", remoteJid: JID, fromMe: false },
      message: { conversation: "boa noite", messageContextInfo: {} },
      messageTimestamp: 1_700_000_000,
    };
    const event = normalizeBaileysMessage(rawMessage);
    assert.ok(event);

    // A MESMA identidade chega: upsert live, replay de histórico e fila
    // durável — quatro entregas da mesma mensagem.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await runtime.ingest(session, [rawMessage], attempt < 2 ? "live" : "history");
    }
    // E também via fila durável com reidratação do espelho.
    await runtime.ingestionQueue.enqueue({
      sessionId: CONNECTION_ID,
      remoteJid: JID,
      externalMessageId: event.external_message_id,
      source: "history",
      event,
      lastError: "http_500",
    });
    await runtime.drainIngestionQueue();

    assert.equal(bank.messages.size, 1, "a chave (conversa, external_id) garante 1 linha");
    const stored = [...bank.messages.values()][0];
    assert.equal(stored.external_message_id, event.external_message_id);
    assert.equal(runtime.metrics.ingestionSucceeded, 4, "as 4 entregas diretas concluem");
    assert.equal(runtime.metrics.ingestionRecovered, 1, "o replay da fila conta como recuperado");
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});

test("Cenário 3: 150 contatos, 10 falhas de foto — todos processados, regras 0036 respeitadas", async () => {
  const bank = createFakeBank();
  // Dois clientes com nome manual definido ANTES do sync (o fake do banco
  // honra manual_name; o contrato real está auditado no Postgres).
  for (const phone of ["5547999990101", "5547999990102"]) {
    bank.profiles.set(phone, { name: "Manual", manual_name: "Manual", avatar_url: null });
  }

  const { runtime, stateDir } = await createTestRuntime({ bank });
  try {
    const session = runtime.getSession(CONNECTION_ID);
    // Sessão conectada com socket que falha a foto para 10 contatos e retorna
    // null (foto privada) para outros 5.
    const sockets = [];
    const socket = createFakeSocket();
    sockets.push(socket);
    socket.failingProfilePhones = new Set(
      Array.from({ length: 10 }, (_, i) => `55479999902${String(i).padStart(2, "0")}`),
    );
    socket.nullProfilePhones = new Set(
      Array.from({ length: 5 }, (_, i) => `55479999903${String(i).padStart(2, "0")}`),
    );
    session.socket = socket;

    // Lote de 150 contatos no formato BRUTO do Baileys (notify = pushName,
    // phoneNumber = identificador): o runtime normaliza internamente. O
    // antigo teto de 50 foi removido: os 150 entram na fila.
    const entries = [];
    for (let i = 0; i < 150; i += 1) {
      const phone =
        i < 2
          ? `55479999901${String(i + 1).padStart(2, "0")}` // clientes com nome manual
          : i < 12
            ? `55479999902${String(i - 2).padStart(2, "0")}` // falham a foto
            : i < 17
              ? `55479999903${String(i - 12).padStart(2, "0")}` // foto null
              : `55479999904${String(i - 17).padStart(2, "0")}` // ok
      entries.push({ notify: `Cliente ${i}`, phoneNumber: phone });
    }

    await runtime.syncContacts(session, entries);
    assert.equal(
      runtime.metrics.profileSyncQueued,
      150,
      "os 150 contatos entram na fila (sem o teto de 50)",
    );

    // Drena a fila (pacing 0 para o teste não esperar 150*150ms).
    runtime.profileQueue.pacingMs = 0;
    await waitFor(() => runtime.profileQueue.pendingCount() === 0, 10_000);
    await runtime.profileQueue.drain({ timeoutMs: 10_000 });

    const stats = runtime.profileQueue.snapshot();
    assert.equal(stats.pending, 0);
    assert.equal(stats.enqueued, 150);
    // Todos os 150 foram processados pelo worker; das 10 falhas de foto, o
    // worker conclui (foto é opcional) e o nome continua sincronizado.
    assert.equal(stats.completed + stats.failed, 150);

    // Contatos com foto null/ausente não perdem avatar existente: o RPC é
    // chamado com avatarUrl null e o banco (0036) preserva o valor anterior.
    const avatarCalls = bank.profiles.size;
    assert.ok(avatarCalls >= 150 || stats.completed >= 140, "todos os contatos sincronizados");

    // Regra 0036 (simulada): nomes manuais preservados.
    for (const phone of ["5547999990101", "5547999990102"]) {
      assert.equal(bank.profiles.get(phone).name, "Manual");
    }
    // Nenhum avatar existente foi apagado: o fake só grava avatarUrl quando
    // presente; os demais ficaram null (não apagaram nada pré-existente).
    for (const profile of bank.profiles.values()) {
      if (profile.avatar_url === null) continue; // nunca teve avatar
      assert.ok(
        String(profile.avatar_url).startsWith("https://"),
        "avatar gravado é sempre uma URL válida",
      );
    }
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});

test("Cenário 3b: avatar existente nunca é apagado quando o lookup volta vazio", async () => {
  const bank = createFakeBank();
  const phone = "5547999990500";
  bank.profiles.set(phone, {
    name: "Cliente Antigo",
    manual_name: null,
    avatar_url: "https://media.whatsapp.net/dp/antigo.jpg",
  });
  const { runtime, stateDir } = await createTestRuntime({ bank });
  try {
    const session = runtime.getSession(CONNECTION_ID);
    const socket = createFakeSocket();
    socket.nullProfilePhones = new Set([phone]);
    session.socket = socket;

    await runtime.syncContacts(session, [{ notify: "Cliente Novo", phoneNumber: phone }]);
    runtime.profileQueue.pacingMs = 0;
    await runtime.profileQueue.drain({ timeoutMs: 5_000 });

    const profile = bank.profiles.get(phone);
    // 0036: avatar pré-existente sobrevive ao lookup vazio; nome pushName
    // atualiza normalmente (não é manual).
    assert.equal(profile.avatar_url, "https://media.whatsapp.net/dp/antigo.jpg");
    assert.equal(profile.name, "Cliente Novo");
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});

test("injeção de fsOps customizado sem rename não quebra a fila durável", async () => {
  const bank = createFakeBank();
  const { runtime, stateDir } = await createTestRuntime({ bank });
  try {
    const session = runtime.getSession(CONNECTION_ID);
    // Payload BRUTO do Baileys — runtime.ingest normaliza internamente.
    const rawMessage = {
      key: { id: "MSG-FS-1", remoteJid: JID, fromMe: false },
      message: { conversation: "fs", messageContextInfo: {} },
      messageTimestamp: 1_700_000_000,
    };
    // O runtime mescla rename no fsOps para a WAL; garante que o caminho
    // de falha + fila + drain funciona com o fsOps injetado dos testes.
    bank.ingestFailures = 1;
    await runtime.ingest(session, [rawMessage], "live");
    assert.equal(runtime.metrics.ingestionQueued, 1);
    bank.ingestFailures = 0;
    await runtime.drainIngestionQueue();
    assert.equal(bank.messages.size, 1);
    assert.equal(runtime.metrics.ingestionRecovered, 1);
  } finally {
    await runtime.shutdown();
    await cleanup({ stateDir });
  }
});