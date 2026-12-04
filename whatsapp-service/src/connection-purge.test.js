// Exclusão definitiva de conexão (runtime real + volume temporário).
//
// O banco e o Storage são simulados em memória com as MESMAS regras das RPCs
// da migration 0039 (escopo por UUID, bloqueios de atribuição, recusa com
// objetos remanescentes, marca de exclusão obrigatória). Nada aqui toca em
// Supabase real ou em dados de produção.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
import { journalId } from "./ingestion-journal.js";
import { PairingError } from "./multi-session-helpers.js";
import { isConnectionMediaPath } from "./supabase.js";

const PRIMARY_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const OTHER_ID = "304411d7-45e3-49e4-8af5-a90cd0e3f743";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TARGET_PHONE = "+5547992209877";
const OTHER_PHONE = "+5547988887777";
const SHARED_CUSTOMER = "cust-shared";

const silentLogger = { info() {}, warn() {}, error() {}, child() { return silentLogger; } };

/** Banco + Storage em memória, fiel às regras de 0039. */
function createDatabase() {
  const db = {
    connections: new Map([
      [TARGET_ID, { id: TARGET_ID, org: ORG, phone: TARGET_PHONE, deletionRequested: false }],
      [OTHER_ID, { id: OTHER_ID, org: ORG, phone: OTHER_PHONE, deletionRequested: false }],
    ]),
    customers: new Map([
      [SHARED_CUSTOMER, { id: SHARED_CUSTOMER, org: ORG, phone: "+5547911112222" }],
      ["cust-only-target", { id: "cust-only-target", org: ORG, phone: "+5547933334444" }],
    ]),
    conversations: [
      { id: "conv-t1", connectionId: TARGET_ID, org: ORG, customerId: SHARED_CUSTOMER },
      { id: "conv-t2", connectionId: TARGET_ID, org: ORG, customerId: "cust-only-target" },
      { id: "conv-o1", connectionId: OTHER_ID, org: ORG, customerId: SHARED_CUSTOMER },
    ],
    messages: [
      { id: "m1", conversationId: "conv-t1", origin: TARGET_ID, media: `${TARGET_ID}/aaa.jpg` },
      { id: "m2", conversationId: "conv-t1", origin: TARGET_ID, media: null },
      { id: "m3", conversationId: "conv-t2", origin: TARGET_ID, media: `${TARGET_ID}/bbb.ogg` },
      { id: "o1", conversationId: "conv-o1", origin: OTHER_ID, media: `${OTHER_ID}/ccc.jpg` },
      { id: "o2", conversationId: "conv-o1", origin: OTHER_ID, media: null },
    ],
    storage: new Set([`${TARGET_ID}/aaa.jpg`, `${TARGET_ID}/bbb.ogg`, `${TARGET_ID}/orphan.pdf`, `${OTHER_ID}/ccc.jpg`]),
    purges: new Map(),
    protectedConnections: new Set(),
    failures: { storageDelete: 0, purgeRpc: 0, stateRpc: 0, protectRpc: 0 },
    calls: [],
  };

  function conversationOf(message) {
    return db.conversations.find((conversation) => conversation.id === message.conversationId);
  }

  function report(connectionId) {
    const prefix = `${connectionId}/`;
    const connection = db.connections.get(connectionId);
    const ownConversations = db.conversations.filter((c) => c.connectionId === connectionId);
    const ownIds = new Set(ownConversations.map((c) => c.id));
    const own = db.messages.filter((m) => ownIds.has(m.conversationId));
    const outside = db.messages.filter((m) => !ownIds.has(m.conversationId));
    const blockers = [];
    const unattributed = own.filter((m) => m.origin == null).length;
    const foreign = own.filter((m) => m.origin != null && m.origin !== connectionId).length;
    const externalOrigin = outside.filter((m) => m.origin === connectionId).length;
    const crossTenant = ownConversations.filter((c) => c.org !== connection?.org).length;
    const sharedMedia = outside.filter((m) => typeof m.media === "string" && m.media.startsWith(prefix)).length;
    if (unattributed) blockers.push("unattributed_history");
    if (foreign) blockers.push("foreign_origin_history");
    if (externalOrigin) blockers.push("origin_outside_connection");
    if (crossTenant) blockers.push("cross_tenant_conversations");
    if (sharedMedia) blockers.push("shared_media_reference");
    return {
      conversations: ownConversations.length,
      messages: own.length,
      media_messages: own.filter((m) => m.media).length,
      storage_objects: [...db.storage].filter((path) => path.startsWith(prefix)).length,
      unattributed_messages: unattributed,
      origin_outside_connection_messages: externalOrigin,
      customers_linked: new Set(ownConversations.map((c) => c.customerId)).size,
      blockers,
    };
  }

  const supabase = {
    async protectPrimaryConnection(connectionId) {
      db.calls.push({ op: "protect", connectionId });
      if (db.failures.protectRpc > 0) {
        db.failures.protectRpc -= 1;
        throw Object.assign(new Error("Supabase RPC failed (503)"), { status: 503 });
      }
      db.protectedConnections.add(connectionId);
      return { connection_id: connectionId, protected: true };
    },
    async getConnectionPurgeState(connectionId) {
      db.calls.push({ op: "state", connectionId });
      if (db.failures.stateRpc > 0) {
        db.failures.stateRpc -= 1;
        throw Object.assign(new Error("Supabase RPC failed (503)"), { status: 503 });
      }
      const row = db.connections.get(connectionId);
      return {
        connection_id: connectionId,
        exists: Boolean(row),
        phone_number: row?.phone ?? null,
        deletion_requested: Boolean(row?.deletionRequested),
        purge_recorded: db.purges.has(connectionId),
        purge_protected: db.protectedConnections.has(connectionId),
        report: report(connectionId),
      };
    },
    async listConnectionMediaObjects(connectionId, limit = 500) {
      db.calls.push({ op: "listMedia", connectionId });
      const row = db.connections.get(connectionId);
      if (row && !row.deletionRequested) throw Object.assign(new Error("connection_not_deleting"), { code: "connection_not_deleting" });
      if (!row && !db.purges.has(connectionId)) throw Object.assign(new Error("connection_not_found"), { code: "connection_not_found" });
      return [...db.storage].filter((path) => path.startsWith(`${connectionId}/`)).sort().slice(0, limit)
        .map((storage_path) => ({ storage_path }));
    },
    async deleteConnectionMediaObjects(connectionId, paths) {
      db.calls.push({ op: "deleteMedia", connectionId, paths: [...paths] });
      for (const path of paths) {
        if (!isConnectionMediaPath(connectionId, path)) throw new Error("media_path_out_of_scope");
      }
      if (db.failures.storageDelete > 0) {
        db.failures.storageDelete -= 1;
        // Falha no meio do lote: só o primeiro objeto foi removido.
        db.storage.delete(paths[0]);
        throw Object.assign(new Error("media_purge_delete_failed"), { code: "media_purge_delete_failed", status: 500 });
      }
      for (const path of paths) db.storage.delete(path);
      return paths.length;
    },
    async purgeConnectionData(connectionId, expectedPhone) {
      db.calls.push({ op: "purgeData", connectionId, expectedPhone });
      const row = db.connections.get(connectionId);
      if (row && db.protectedConnections.has(connectionId)) {
        throw Object.assign(new Error("primary_connection_protected"), { code: "primary_connection_protected" });
      }
      if (!row) {
        if (db.purges.get(connectionId)?.purgedAt) return { connection_id: connectionId, deleted: true, already_deleted: true };
        throw Object.assign(new Error("connection_not_found"), { code: "connection_not_found" });
      }
      if (!row.deletionRequested) throw Object.assign(new Error("connection_not_deleting"), { code: "connection_not_deleting" });
      if (row.phone !== expectedPhone) throw Object.assign(new Error("phone_confirmation_mismatch"), { code: "phone_confirmation_mismatch" });
      const r = report(connectionId);
      if (r.blockers.length) throw Object.assign(new Error("purge_blocked"), { code: "purge_blocked", report: r });
      if (r.storage_objects > 0) throw Object.assign(new Error("storage_not_empty"), { code: "storage_not_empty", report: r });
      if (db.failures.purgeRpc > 0) {
        db.failures.purgeRpc -= 1;
        // Transação revertida: nada muda.
        throw Object.assign(new Error("Supabase RPC purge failed (500)"), { status: 500, code: "purge_rpc_failed" });
      }
      const ownIds = new Set(db.conversations.filter((c) => c.connectionId === connectionId).map((c) => c.id));
      const before = db.messages.length;
      db.messages = db.messages.filter((m) => !ownIds.has(m.conversationId));
      const deletedMessages = before - db.messages.length;
      db.conversations = db.conversations.filter((c) => c.connectionId !== connectionId);
      db.connections.delete(connectionId);
      const counts = { messages: deletedMessages, conversations: ownIds.size, connection: 1 };
      db.purges.set(connectionId, { purgedAt: new Date().toISOString(), counts });
      return { connection_id: connectionId, deleted: true, already_deleted: false, counts, customers_preserved: r.customers_linked };
    },
    async ingest(connectionId, event) {
      db.calls.push({ op: "ingest", connectionId, event });
      if (db.connections.get(connectionId)?.deletionRequested) {
        throw Object.assign(new Error("connection_deleting"), { code: "connection_deleting", status: 409 });
      }
    },
    async setStatus() {},
    async listConnections() { return []; },
    async getConfiguredPhone(connectionId) { return db.connections.get(connectionId)?.phone?.slice(1) ?? null; },
  };

  /** Equivalente a `request_whatsapp_connection_purge` (admin, mesma org). */
  db.request = (connectionId) => {
    const row = db.connections.get(connectionId);
    if (db.protectedConnections.has(connectionId)) throw Object.assign(new Error("primary_connection_protected"), { code: "primary_connection_protected" });
    const r = report(connectionId);
    if (r.blockers.length) throw Object.assign(new Error("purge_blocked"), { report: r });
    row.deletionRequested = true;
    if (!db.purges.has(connectionId)) db.purges.set(connectionId, { purgedAt: null });
  };
  db.supabase = supabase;
  return db;
}

function fakeSocket() {
  return {
    user: { id: "5547988887777:1@s.whatsapp.net" },
    ended: false,
    ev: { on() {} },
    end() { this.ended = true; },
    async sendMessage() { throw new Error("must not send"); },
  };
}

async function setup({ db = createDatabase(), config = {} } = {}) {
  const authDir = await mkdtemp(join(tmpdir(), "wa-purge-"));
  const runtime = new MultiSessionRuntime({
    config: { authDir, connectionId: PRIMARY_ID, multiSession: true, enabled: true, purgeDrainTimeoutMs: 100, purgeSessionStopTimeoutMs: 100, ...config },
    supabase: db.supabase,
    logger: silentLogger,
    resolveVersion: async () => null,
    makeSocket: () => fakeSocket(),
    downloadMedia: async () => { throw new Error("no media in this test"); },
  });

  // Credenciais: conexão alvo (canônico + irmão legado), outra conexão e principal.
  const targetDir = join(authDir, "connections", TARGET_ID);
  const targetLegacyDir = `${authDir}.connections/${TARGET_ID}`;
  const otherDir = join(authDir, "connections", OTHER_ID);
  for (const dir of [targetDir, targetLegacyDir, otherDir]) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "creds.json"), JSON.stringify({ registered: true }));
    await writeFile(join(dir, "app-state-sync-key-1.json"), "{}");
  }
  await writeFile(join(authDir, "creds.json"), JSON.stringify({ registered: true }));

  // Sessões ativas em memória para as duas conexões.
  const target = runtime.getSession(TARGET_ID);
  const other = runtime.getSession(OTHER_ID);
  target.socket = fakeSocket();
  target.authState = { creds: { registered: true } };
  other.socket = fakeSocket();
  other.authState = { creds: { registered: true } };

  // Journals pendentes e receipts das duas conexões.
  await runtime.journal.init();
  const ingestionIds = {
    target: journalId(TARGET_ID, "5547911112222@s.whatsapp.net", "PENDING-T"),
    other: journalId(OTHER_ID, "5547911112222@s.whatsapp.net", "PENDING-O"),
  };
  await runtime.journal.stage(ingestionIds.target, { connectionId: TARGET_ID, event: { external_message_id: "PENDING-T" }, origin: "live" });
  await runtime.journal.stage(ingestionIds.other, { connectionId: OTHER_ID, event: { external_message_id: "PENDING-O" }, origin: "live" });
  // Temporário de gravação interrompida, legível, da conexão alvo.
  const tmpSource = journalId(TARGET_ID, "tmp");
  await runtime.journal.write(tmpSource, { version: 1, payload: { connectionId: TARGET_ID, event: {} }, attempts: 0, nextAttempt: 0 });
  await rename(runtime.journal.path(tmpSource), `${runtime.journal.path(tmpSource)}.abcdef.tmp`);

  await runtime.outboundReceipts.init();
  const receiptIds = { target: journalId(TARGET_ID, "req-1"), other: journalId(OTHER_ID, "req-2") };
  await runtime.outboundReceipts.write(receiptIds.target, { connectionId: TARGET_ID, hash: "h1", state: "sending", createdAt: new Date().toISOString() });
  await runtime.outboundReceipts.write(receiptIds.other, { connectionId: OTHER_ID, hash: "h2", state: "persisted", createdAt: new Date().toISOString() });

  // Fila de mídia pendente das duas conexões.
  runtime.mediaQueue.push({ session: target, event: {}, message: {}, metadata: {} });
  runtime.mediaQueue.push({ session: other, event: {}, message: {}, metadata: {} });
  runtime.customerProfileCache.set(`${TARGET_ID}:5547911112222`, Date.now() + 1000);
  runtime.customerProfileCache.set(`${OTHER_ID}:5547911112222`, Date.now() + 1000);

  return { db, runtime, authDir, targetDir, targetLegacyDir, otherDir, target, other, ingestionIds, receiptIds };
}

async function exists(path) {
  return stat(path).then(() => true, () => false);
}

function assertOtherConnectionIntact(ctx) {
  const { db, runtime, other, ingestionIds, receiptIds } = ctx;
  assert.ok(db.connections.has(OTHER_ID), "cadastro da outra conexão preservado");
  assert.deepEqual(db.conversations.filter((c) => c.connectionId === OTHER_ID).map((c) => c.id), ["conv-o1"]);
  assert.deepEqual(db.messages.filter((m) => m.conversationId === "conv-o1").map((m) => m.id), ["o1", "o2"]);
  assert.ok(db.storage.has(`${OTHER_ID}/ccc.jpg`), "mídia da outra conexão preservada");
  assert.ok(db.customers.has(SHARED_CUSTOMER), "cliente compartilhado preservado");
  assert.equal(runtime.sessions.get(OTHER_ID), other, "sessão da outra conexão continua registrada");
  assert.equal(other.socket?.ended, false, "socket da outra conexão não foi encerrado");
  assert.ok(runtime.mediaQueue.some((item) => item.session === other), "fila de mídia da outra conexão preservada");
  assert.ok(runtime.customerProfileCache.has(`${OTHER_ID}:5547911112222`));
  return Promise.all([
    runtime.journal.read(ingestionIds.other).then((record) => assert.equal(record?.payload?.connectionId, OTHER_ID, "journal da outra conexão preservado")),
    runtime.outboundReceipts.read(receiptIds.other).then((record) => assert.equal(record?.connectionId, OTHER_ID, "receipt da outra conexão preservado")),
    exists(join(ctx.otherDir, "creds.json")).then((value) => assert.equal(value, true, "credenciais da outra conexão preservadas")),
    exists(join(ctx.authDir, "creds.json")).then((value) => assert.equal(value, true, "credenciais da principal preservadas")),
  ]);
}

test("exclui conexão com conversas, mídias, journals, receipts e credenciais — somente a escolhida", async () => {
  const ctx = await setup();
  const { db, runtime, target } = ctx;
  db.request(TARGET_ID);

  const result = await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);

  assert.equal(result.complete, true);
  assert.equal(result.alreadyDeleted, false);
  for (const layer of ["validation", "session", "pendingOperations", "ingestionJournal", "outboundReceipts", "credentials", "storage", "database", "verification", "memory"]) {
    assert.equal(result.layers[layer]?.status, "ok", `camada ${layer}`);
  }
  assert.equal(result.layers.storage.deletedObjects, 3, "inclui objeto órfão do prefixo");
  assert.equal(result.layers.ingestionJournal.removed, 1);
  assert.equal(result.layers.ingestionJournal.temporaryRemoved, 1);
  assert.equal(result.layers.outboundReceipts.removed, 1);
  assert.equal(result.layers.credentials.removedDirectories, 2, "canônico e irmão legado");
  assert.equal(result.layers.pendingOperations.mediaQueueRemoved, 1);
  assert.deepEqual(result.layers.database.deleted, { messages: 3, conversations: 2, connection: 1 });

  // Conexão alvo: nada sobrou.
  assert.equal(db.connections.has(TARGET_ID), false);
  assert.equal(db.conversations.some((c) => c.connectionId === TARGET_ID), false);
  assert.equal([...db.storage].some((path) => path.startsWith(`${TARGET_ID}/`)), false);
  assert.equal(await exists(ctx.targetDir), false);
  assert.equal(await exists(ctx.targetLegacyDir), false);
  assert.equal(target.socket, null);
  assert.equal(runtime.sessions.has(TARGET_ID), false);
  assert.equal(runtime.customerProfileCache.has(`${TARGET_ID}:5547911112222`), false);
  assert.equal((await runtime.journal.countMatching((r) => r?.payload?.connectionId === TARGET_ID)).matching, 0);
  assert.equal((await runtime.outboundReceipts.countMatching((r) => r?.connectionId === TARGET_ID)).matching, 0);
  assert.equal(db.customers.has("cust-only-target"), true, "clientes nunca são apagados pela purga");

  // Ordem: Storage antes do banco; o banco é a última camada destrutiva.
  const ops = db.calls.map((call) => call.op);
  assert.ok(ops.lastIndexOf("deleteMedia") < ops.indexOf("purgeData"));

  // Sem reativação: qualquer operação nova é recusada.
  assert.throws(() => runtime.getSession(TARGET_ID), (error) => error.code === "connection_deleting");
  await assert.rejects(() => runtime.send(TARGET_ID, "5547911112222", "oi"), (error) => error.code === "connection_deleting");
  await assert.rejects(() => runtime.reconnect(TARGET_ID), (error) => error.code === "connection_deleting");

  await assertOtherConnectionIntact(ctx);
  assert.equal(runtime.journal.pending, 1, "pending do journal acompanha a remoção");
});

test("a outra conexão continua funcionando depois da purga (ingestão e histórico)", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  await ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  const record = await ctx.runtime.journal.read(ctx.ingestionIds.other);
  await ctx.runtime.processJournalRecord(record.payload);
  assert.ok(ctx.db.calls.some((call) => call.op === "ingest" && call.connectionId === OTHER_ID));
  assert.equal(ctx.runtime.getSession(OTHER_ID), ctx.other);
});

test("confirmação com número incorreto não apaga nada", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, "+5547900000000"), (error) => error.code === "phone_confirmation_mismatch" && error.status === 400);
  assert.equal(ctx.db.calls.some((call) => ["deleteMedia", "purgeData"].includes(call.op)), false);
  assert.equal(await exists(join(ctx.targetDir, "creds.json")), true);
  assert.equal(ctx.target.socket?.ended, false);
  assert.equal(ctx.runtime.isPurgeLocked(TARGET_ID), false);
});

test("sem solicitação administrativa no banco o serviço recusa purgar", async () => {
  const ctx = await setup();
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => error.code === "purge_not_requested");
  assert.equal(ctx.db.storage.size, 4);
  assert.equal(await exists(ctx.targetDir), true);
});

test("conexão principal é protegida sem nenhuma chamada externa", async () => {
  const ctx = await setup();
  await assert.rejects(() => ctx.runtime.purgeConnection(PRIMARY_ID, "+5547996162721"), (error) => error.code === "primary_connection_protected");
  assert.equal(ctx.db.calls.length, 0);
  const { runtime } = await setup({ config: { connectionId: null } });
  await assert.rejects(() => runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => error.code === "primary_connection_protected",
    "sem conexão principal configurada a purga falha fechada");
});

test("mensagens sem origin_connection_id bloqueiam a exclusão sem apagar nada", async () => {
  const db = createDatabase();
  db.messages.push({ id: "legacy", conversationId: "conv-t1", origin: null, media: null });
  const ctx = await setup({ db });
  ctx.db.connections.get(TARGET_ID).deletionRequested = true; // marca anterior ao legado chegar
  await assert.rejects(
    () => ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE),
    (error) => error.code === "purge_blocked" && error.details.blockers.includes("unattributed_history"),
  );
  assert.equal(ctx.db.messages.some((m) => m.id === "legacy"), true, "nenhuma inferência: registro preservado");
  assert.equal(ctx.db.storage.size, 4);
  assert.equal(await exists(ctx.targetDir), true);
  assert.equal(ctx.runtime.isPurgeLocked(TARGET_ID), false, "bloqueio de atribuição acontece antes da trava local");
});

test("falha no Storage: resultado parcial, banco intacto, conexão travada e retry idempotente conclui", async () => {
  const ctx = await setup();
  const { db, runtime } = ctx;
  db.request(TARGET_ID);
  db.failures.storageDelete = 1;

  await assert.rejects(() => runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => {
    assert.equal(error.code, "purge_storage_failed");
    assert.equal(error.details.complete, false);
    assert.equal(error.details.failedLayer, "storage");
    assert.equal(error.details.retryable, true);
    assert.equal(error.details.layers.credentials.status, "ok");
    return true;
  });
  assert.equal(db.connections.has(TARGET_ID), true, "banco não foi tocado antes do Storage terminar");
  assert.equal(db.messages.filter((m) => m.conversationId.startsWith("conv-t")).length, 3);
  assert.equal(runtime.isPurgeLocked(TARGET_ID), true, "sem reativação após falha parcial");
  assert.throws(() => runtime.getSession(TARGET_ID), (error) => error.code === "connection_deleting");
  await runtime.ingest({ connectionId: TARGET_ID, stopping: false }, [{ key: { id: "X", remoteJid: "5547911112222@s.whatsapp.net" } }], "live");
  assert.equal(db.calls.some((call) => call.op === "ingest" && call.connectionId === TARGET_ID), false, "ingestão bloqueada");

  const retry = await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(retry.complete, true);
  assert.equal(retry.layers.ingestionJournal.removed, 0, "segunda passada é idempotente");
  assert.equal(db.connections.has(TARGET_ID), false);
  await assertOtherConnectionIntact(ctx);
});

test("falha no banco: Storage já limpo, dados relacionais preservados e retry conclui", async () => {
  const ctx = await setup();
  const { db, runtime } = ctx;
  db.request(TARGET_ID);
  db.failures.purgeRpc = 1;

  await assert.rejects(() => runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => {
    assert.equal(error.code, "purge_database_failed");
    assert.equal(error.details.failedLayer, "database");
    assert.equal(error.details.layers.storage.status, "ok");
    return true;
  });
  assert.equal(db.connections.has(TARGET_ID), true);
  assert.equal(db.conversations.filter((c) => c.connectionId === TARGET_ID).length, 2);

  const retry = await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(retry.complete, true);
  assert.equal(retry.layers.storage.deletedObjects, 0);
  assert.equal(db.connections.has(TARGET_ID), false);
  await assertOtherConnectionIntact(ctx);
});

test("falha ao parar a sessão Baileys interrompe antes de apagar qualquer dado", async () => {
  const ctx = await setup();
  const { db, runtime, target } = ctx;
  db.request(TARGET_ID);
  target.connectPromise = new Promise(() => {}); // conexão travada que nunca termina

  await assert.rejects(() => runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => {
    assert.equal(error.code, "purge_session_stop_failed");
    assert.equal(error.details.failedLayer, "session");
    return true;
  });
  assert.equal(db.storage.size, 4);
  assert.equal(db.connections.has(TARGET_ID), true);
  assert.equal(await exists(join(ctx.targetDir, "creds.json")), true);
  assert.ok(await runtime.journal.read(ctx.ingestionIds.target), "journal preservado até a sessão parar");
  assert.equal(runtime.isPurgeLocked(TARGET_ID), true);

  target.connectPromise = null;
  runtime.sessions.set(TARGET_ID, target);
  const retry = await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(retry.complete, true);
});

test("banco indisponível na validação: nada é travado nem apagado", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  ctx.db.failures.stateRpc = 1;
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => error.code === "purge_state_unavailable" && error.status === 503);
  assert.equal(ctx.runtime.isPurgeLocked(TARGET_ID), false);
  assert.equal(ctx.db.storage.size, 4);
});

test("download de mídia em andamento impede a purga até drenar", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  ctx.runtime.activeMediaByConnection.set(TARGET_ID, 1);
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => error.code === "purge_media_drain_timeout" && error.details.failedLayer === "pendingOperations");
  assert.equal(ctx.db.storage.size, 4);
  ctx.runtime.activeMediaByConnection.delete(TARGET_ID);
  assert.equal((await ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE)).complete, true);
});

test("journal de conexão travada não é reprocessado e retry após conclusão é idempotente", async () => {
  const ctx = await setup();
  const { db, runtime } = ctx;
  db.request(TARGET_ID);
  runtime.purgeLocked.add(TARGET_ID);
  await assert.rejects(() => runtime.processJournalRecord({ connectionId: TARGET_ID, event: {} }), (error) => error.code === "connection_deleting");
  runtime.purgeLocked.delete(TARGET_ID);

  await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  const again = await runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(again.complete, true);
  assert.equal(again.alreadyDeleted, true);
  assert.equal(again.layers.storage.deletedObjects, 0);
});

test("retry concorrente após timeout acompanha a purga em andamento sem duplicar operações", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  const first = ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  const retry = ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  const [firstResult, retryResult] = await Promise.all([first, retry]);
  assert.equal(firstResult.complete, true);
  assert.equal(retryResult, firstResult, "as duas chamadas compartilham o mesmo resultado");
  assert.equal(ctx.db.calls.filter((call) => call.op === "purgeData").length, 1, "RPC destrutiva executada uma única vez");
  await assertOtherConnectionIntact(ctx);
});

test("conexão inexistente/nunca solicitada e IDs inválidos são recusados", async () => {
  const ctx = await setup();
  const unknown = "405511e8-56f4-4af5-9b06-b01de1f4a854";
  await assert.rejects(() => ctx.runtime.purgeConnection(unknown, TARGET_PHONE), (error) => error.code === "connection_not_found");
  await assert.rejects(() => ctx.runtime.purgeConnection("../../etc", TARGET_PHONE), (error) => error instanceof PairingError && error.status === 400);
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, "5547"), (error) => error.code === "invalid_phone_confirmation");
});

test("caminhos de Storage fora do prefixo da conexão nunca são aceitos", () => {
  assert.equal(isConnectionMediaPath(TARGET_ID, `${TARGET_ID}/abc.jpg`), true);
  assert.equal(isConnectionMediaPath(TARGET_ID, `${TARGET_ID}/sub/abc.jpg`), true);
  assert.equal(isConnectionMediaPath(TARGET_ID, `${OTHER_ID}/abc.jpg`), false);
  assert.equal(isConnectionMediaPath(TARGET_ID, `${TARGET_ID}/../${OTHER_ID}/abc.jpg`), false);
  assert.equal(isConnectionMediaPath(TARGET_ID, `${TARGET_ID}`), false);
  assert.equal(isConnectionMediaPath(TARGET_ID, `${TARGET_ID}//abc.jpg`), false);
  assert.equal(isConnectionMediaPath(TARGET_ID, `x${TARGET_ID}/abc.jpg`), false);
});

test("unreadable/temporários sem dono comprovável são mantidos e reportados", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  const dir = ctx.runtime.journal.directory;
  await writeFile(join(dir, `${"f".repeat(64)}.wal.0011.tmp`), Buffer.from("partial-garbage"));
  const result = await ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(result.complete, true);
  assert.equal(result.layers.ingestionJournal.unattributedFiles >= 1, true);
  assert.ok((await readdir(dir)).includes(`${"f".repeat(64)}.wal.0011.tmp`), "nunca apaga por suposição");
});

test("principal é registrada como protegida no banco antes de qualquer purga", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  await ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  const ops = ctx.db.calls.map((call) => call.op);
  assert.ok(ops.indexOf("protect") >= 0 && ops.indexOf("protect") < ops.indexOf("state"), "registro antes da validação");
  assert.deepEqual([...ctx.db.protectedConnections], [PRIMARY_ID]);
  assert.equal(await ctx.runtime.ensurePrimaryProtected(), true, "registro idempotente");
});

test("conexão protegida no banco nunca é travada, parada ou apagada pelo serviço", async () => {
  const ctx = await setup();
  const { db, runtime, target } = ctx;
  db.request(TARGET_ID);
  // Proteção registrada depois da marca (ex.: servidor com outra principal configurada).
  db.protectedConnections.add(TARGET_ID);
  await assert.rejects(() => runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => error.code === "primary_connection_protected" && error.status === 409);
  assert.equal(runtime.isPurgeLocked(TARGET_ID), false);
  assert.equal(target.socket?.ended, false, "sessão não foi encerrada");
  assert.equal(await exists(join(ctx.targetDir, "creds.json")), true, "credenciais preservadas");
  assert.ok(await runtime.journal.read(ctx.ingestionIds.target), "journal preservado");
  assert.equal(db.storage.size, 4);
  assert.equal(db.connections.has(TARGET_ID), true);
  assert.equal(db.calls.some((call) => ["listMedia", "deleteMedia", "purgeData"].includes(call.op)), false);
});

test("banco também recusa purgar conexão protegida na etapa relacional", async () => {
  const db = createDatabase();
  db.request(TARGET_ID);
  const original = db.supabase.getConnectionPurgeState;
  // Simula proteção registrada entre a validação e a RPC final.
  db.supabase.getConnectionPurgeState = async (id) => {
    const state = await original(id);
    db.protectedConnections.add(TARGET_ID);
    return { ...state, purge_protected: false };
  };
  const ctx = await setup({ db });
  await assert.rejects(() => ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE), (error) => {
    assert.equal(error.code, "primary_connection_protected");
    assert.equal(error.details.failedLayer, "database");
    return true;
  });
  assert.equal(db.connections.has(TARGET_ID), true, "nenhum dado relacional removido");
  assert.equal(db.conversations.filter((c) => c.connectionId === TARGET_ID).length, 2);
});

test("falha ao registrar a principal não impede excluir uma secundária (recusa local continua valendo)", async () => {
  const ctx = await setup();
  ctx.db.request(TARGET_ID);
  ctx.db.failures.protectRpc = 1;
  const result = await ctx.runtime.purgeConnection(TARGET_ID, TARGET_PHONE);
  assert.equal(result.complete, true);
  await assert.rejects(() => ctx.runtime.purgeConnection(PRIMARY_ID, "+5547996162721"), (error) => error.code === "primary_connection_protected");
  await assertOtherConnectionIntact(ctx);
});
