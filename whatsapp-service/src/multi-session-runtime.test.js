import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync as fsExistsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Browsers, makeCacheableSignalKeyStore, useMultiFileAuthState } from "@whiskeysockets/baileys";
import {
  MultiSessionRuntime,
  baileysCompatibleLogger,
  resolveWhatsAppVersion,
} from "./multi-session-runtime.js";
import { journalId } from "./ingestion-journal.js";
import { SESSION_MARKERS } from "./multi-session-helpers.js";

const LEGACY_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const MAIN_PHONE = "5547996162721";
const SECOND_PHONE = "5547992209877";

const silentLogger = {
  info() {},
  warn() {},
  error() {},
  child() {
    return silentLogger;
  },
};

function createFakeSocket() {
  const handlers = new Map();
  const socket = {
    ended: false,
    user: null,
    pairingRequests: [],
    signalRepository: {},
    ev: {
      on(event, handler) {
        handlers.set(event, handler);
      },
    },
    async requestPairingCode(phone) {
      socket.pairingRequests.push(phone);
      return "ABCD-1234";
    },
    async groupMetadata(jid) {
      return { id: jid, subject: "Grupo de teste" };
    },
    async sendMessage(jid, payload, options) {
      socket.sentMessages = socket.sentMessages ?? [];
      socket.sentMessages.push({ jid, payload, options });
      let message;
      if (payload.document) {
        message = {
          documentMessage: {
            mimetype: payload.mimetype,
            fileName: payload.fileName,
            caption: payload.caption,
            fileLength: payload.document.length,
            contextInfo: payload.contextInfo,
          },
        };
      } else if (payload.image) {
        message = {
          imageMessage: {
            mimetype: payload.mimetype,
            caption: payload.caption,
            fileLength: payload.image.length,
            contextInfo: payload.contextInfo,
          },
        };
      } else if (payload.audio) {
        message = {
          audioMessage: {
            mimetype: payload.mimetype,
            ptt: payload.ptt === true,
            fileLength: payload.audio.length,
            contextInfo: payload.contextInfo,
          },
        };
      } else if (payload.video) {
        message = {
          videoMessage: {
            mimetype: payload.mimetype,
            gifPlayback: payload.gifPlayback === true,
            caption: payload.caption,
            fileLength: payload.video.length,
            contextInfo: payload.contextInfo,
          },
        };
      } else if (payload.contextInfo) {
        message = {
          extendedTextMessage: {
            text: payload.text,
            contextInfo: payload.contextInfo,
          },
        };
      } else {
        message = { conversation: payload.text };
      }
      const sent = {
        key: { id: `outbound-${socket.sentMessages.length}`, fromMe: true, remoteJid: jid },
        message,
        messageTimestamp: Math.floor(Date.now() / 1000),
      };
      return sent;
    },
    end() {
      socket.ended = true;
    },
    readReceiptCalls: [],
    async readMessages(keys) {
      socket.readReceiptCalls.push(keys);
      if (socket.readReceiptImpl) {
        return socket.readReceiptImpl(keys);
      }
      return undefined;
    },
    emit(event, payload) {
      return handlers.get(event)?.(payload);
    },
  };
  return socket;
}

function createFakeSupabase({ connections = [], phones = {} } = {}) {
  const calls = [];
  const mediaUploads = [];
  const mediaStatuses = [];
  const mediaClaims = new Map();
  const textClaims = new Map();
  const forwardedMarks = [];
  const repliedMarks = [];
  const unknownMarks = [];
  const supabase = {
    calls,
    mediaUploads,
    mediaStatuses,
    mediaClaims,
    textClaims,
    forwardedMarks,
    repliedMarks,
    unknownMarks,
    async listConnections() {
      return connections;
    },
    async getConfiguredPhone(connectionId) {
      return phones[connectionId] ?? null;
    },
    async ingest(connectionId, event) {
      calls.push({ op: "ingest", connectionId, event });
    },
    async syncContactNames(connectionId, contacts) {
      calls.push({ op: "syncContactNames", connectionId, contacts });
      return contacts.length;
    },
    async setStatus(connectionId, status) {
      calls.push({ op: "status", connectionId, status });
    },
    async deleteUnpairedConnection(connectionId, expectedPhone) {
      calls.push({ op: "delete", connectionId, expectedPhone });
      return { connection_id: connectionId, deleted: true };
    },
    async uploadMedia(connectionId, externalMessageId, buffer, metadata) {
      mediaUploads.push({ connectionId, externalMessageId, buffer, metadata });
      return { storagePath: `${connectionId}/media.jpg` };
    },
    async setMediaStatus(connectionId, externalMessageId, status, metadata) {
      mediaStatuses.push({ connectionId, externalMessageId, status, metadata });
    },
    async claimOutboundMediaRequest(connectionId, requestId, mediaSha256) {
      const key = `${connectionId}:${requestId}`;
      const existing = mediaClaims.get(key);
      if (!existing) {
        mediaClaims.set(key, { status: "pending", mediaSha256, messageId: null, mediaStored: false });
        return { claimed: true, status: "pending", messageId: null, mediaStored: false, payloadMismatch: false };
      }
      if (existing.mediaSha256 !== mediaSha256) {
        return {
          claimed: false,
          status: existing.status,
          messageId: existing.messageId,
          mediaStored: existing.mediaStored,
          payloadMismatch: true,
        };
      }
      return {
        claimed: false,
        status: existing.status,
        messageId: existing.messageId,
        mediaStored: existing.mediaStored,
        payloadMismatch: false,
      };
    },
    async completeOutboundMediaRequest(connectionId, requestId, externalMessageId, mediaStored) {
      const key = `${connectionId}:${requestId}`;
      const existing = mediaClaims.get(key);
      if (!existing) return false;
      mediaClaims.set(key, { ...existing, status: "sent", messageId: externalMessageId, mediaStored });
      return true;
    },
    async releaseOutboundMediaRequest(connectionId, requestId) {
      return mediaClaims.delete(`${connectionId}:${requestId}`);
    },
    async claimOutboundTextRequest(connectionId, requestId, payloadSha256) {
      const key = `${connectionId}:${requestId}`;
      const existing = textClaims.get(key);
      if (!existing) {
        textClaims.set(key, { status: "pending", payloadSha256, messageId: null });
        return { claimed: true, status: "pending", messageId: null, payloadMismatch: false };
      }
      if (existing.payloadSha256 !== payloadSha256) {
        return { claimed: false, status: existing.status, messageId: existing.messageId, payloadMismatch: true };
      }
      return { claimed: false, status: existing.status, messageId: existing.messageId, payloadMismatch: false };
    },
    async completeOutboundTextRequest(connectionId, requestId, externalMessageId) {
      const key = `${connectionId}:${requestId}`;
      const existing = textClaims.get(key);
      if (!existing) return false;
      textClaims.set(key, { ...existing, status: "sent", messageId: externalMessageId });
      return true;
    },
    async releaseOutboundTextRequest(connectionId, requestId) {
      return textClaims.delete(`${connectionId}:${requestId}`);
    },
    async markOutboundRequestUnknown(connectionId, requestId, requestType = "text", reason = "transport_ambiguous") {
      const key = `${connectionId}:${requestId}`;
      const existing = textClaims.get(key);
      unknownMarks.push({ connectionId, requestId, requestType, reason });
      if (!existing) return false;
      if (existing.status === "pending") {
        textClaims.set(key, { ...existing, status: "unknown", unknownReason: reason });
      }
      return ["unknown", "sent"].includes(textClaims.get(key)?.status);
    },
    async markMessageForwarded(connectionId, chatJid, externalMessageId, forwardedFromMessageId) {
      forwardedMarks.push({ connectionId, chatJid, externalMessageId, forwardedFromMessageId });
      return true;
    },
    async markMessageReplied(connectionId, chatJid, externalMessageId, repliedToMessageId) {
      repliedMarks.push({ connectionId, chatJid, externalMessageId, repliedToMessageId });
      return true;
    },
    async listOrphanedMedia() {
      return [];
    },
    async deleteMediaObject() {
      return true;
    },
    readReceiptsEnabled: false,
    getReadReceiptsEnabled() {
      return supabase.readReceiptsEnabled;
    },
  };
  return supabase;
}

async function createRuntime({
  connections = [],
  phones = { [SECOND_ID]: SECOND_PHONE },
  config = {},
  connectionId = null,
  multiSession = true,
  fsOps = undefined,
  downloadMedia = async () => Readable.from([Buffer.from("media")]),
  logger = silentLogger,
} = {}) {
  const authDir = await mkdtemp(join(tmpdir(), "wa-runtime-"));
  const sockets = [];
  const socketOptions = [];
  const supabase = createFakeSupabase({ connections, phones });
  const runtime = new MultiSessionRuntime({
    config: { authDir, connectionId, multiSession, enabled: true, ...config },
    supabase,
    logger,
    fsOps,
    resolveVersion: async () => null,
    makeSocket: (options) => {
      const socket = createFakeSocket();
      sockets.push(socket);
      socketOptions.push(options);
      return socket;
    },
    downloadMedia,
  });
  return { runtime, authDir, sockets, socketOptions, supabase };
}

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

async function waitForReceiptState(receipts, receiptId, expectedState, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const receipt = await receipts.read(receiptId);
    if (receipt?.state === expectedState) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return null;
}

async function writeCreds(authDir, { registered }) {
  await mkdir(authDir, { recursive: true });
  await writeFile(join(authDir, "creds.json"), JSON.stringify({ registered }), "utf8");
}

test("usa cache em memória para chaves Signal sem remover o store persistente", async () => {
  const { runtime, authDir, socketOptions, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });

  const pairing = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  await pairing;

  const auth = socketOptions[0]?.auth;
  assert.ok(auth?.creds, "as credenciais continuam sendo fornecidas ao socket");
  assert.equal(typeof auth?.keys?.get, "function");
  assert.equal(typeof auth?.keys?.set, "function");

  // O logger entregue ao Baileys precisa da superfície completa: o Baileys
  // chama `logger?.trace` no cache de Signal keys e `logger.trace`/`logger.child`
  // sem optional chaining em outros pontos (regressão do TypeError visto no CI).
  const baileysLogger = socketOptions[0]?.logger;
  for (const method of ["trace", "debug", "info", "warn", "error", "fatal", "child"]) {
    assert.equal(typeof baileysLogger?.[method], "function", `logger.${method} ausente`);
  }

  const key = new Uint8Array([1, 2, 3, 4]);
  await auth.keys.set({ session: { "cache-test": key } });
  const loaded = await auth.keys.get("session", ["cache-test"]);
  assert.deepEqual(Array.from(loaded["cache-test"]), [1, 2, 3, 4]);

  // O diretório da sessão permanece isolado e o socket usa o auth state
  // daquela conexão, sem alterar a sessão principal.
  assert.equal(
    (await stat(join(authDir, "connections", SECOND_ID))).isDirectory(),
    true,
  );
  assert.equal(runtime.sessions.has(LEGACY_ID), false);
});

test("escrita no store cacheado persiste no disco e sobrevive a uma nova instância de auth state", async () => {
  const { runtime, authDir, sockets, socketOptions } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });

  const pairing = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  await pairing;

  const session = runtime.getSession(SECOND_ID);
  // store persistente original (multi-arquivo) entregue pelo useMultiFileAuthState
  const persistent = session.authState.keys;
  // wrapper com cache em memória passado ao socket
  const cached = socketOptions[0]?.auth?.keys;
  assert.notEqual(cached, persistent);

  const key = new Uint8Array([9, 8, 7, 6, 5]);
  await cached.set({ session: { "persist-prova": key } });

  // 1) A escrita pelo store cacheado chegou ao store persistente original,
  //    que lê do disco a cada consulta.
  const viaOriginal = await persistent.get("session", ["persist-prova"]);
  assert.deepEqual(Array.from(viaOriginal["persist-prova"]), [9, 8, 7, 6, 5]);
  // prova direta: o arquivo da chave existe no diretório da sessão secundária
  await stat(join(authDir, "connections", SECOND_ID, "session-persist-prova.json"));

  // 2) Uma NOVA instância do estado de autenticação no mesmo diretório
  //    (store e cache recriados, vazios) recupera a chave do disco —
  //    o cache da primeira instância não foi reaproveitado.
  const { state: novaState } = await useMultiFileAuthState(
    join(authDir, "connections", SECOND_ID),
  );
  assert.notEqual(novaState.keys, persistent);
  const cacheNovo = makeCacheableSignalKeyStore(
    novaState.keys,
    baileysCompatibleLogger(silentLogger),
  );
  assert.notEqual(cacheNovo, cached);
  const viaNova = await cacheNovo.get("session", ["persist-prova"]);
  assert.deepEqual(Array.from(viaNova["persist-prova"]), [9, 8, 7, 6, 5]);

  // 3) Isolamento entre sessões continua preservado: o diretório da sessão
  //    principal (legacy) não tem a chave nem o arquivo correspondente.
  const { state: mainState } = await useMultiFileAuthState(authDir);
  const viaMain = await mainState.keys.get("session", ["persist-prova"]);
  assert.ok(!viaMain["persist-prova"], "a chave não deve existir na sessão principal");
  await assert.rejects(() => stat(join(authDir, "session-persist-prova.json")));
});

test("baileysCompatibleLogger completa métodos ausentes preservando os existentes", () => {
  const calls = [];
  const minimal = {
    info(message) {
      calls.push(message);
    },
    child() {
      return minimal;
    },
  };

  const logger = baileysCompatibleLogger(minimal);

  for (const method of ["trace", "debug", "info", "warn", "error", "fatal", "child"]) {
    assert.equal(typeof logger[method], "function", `logger.${method} ausente`);
  }

  // Métodos existentes continuam delegando ao logger original.
  logger.info("registrado-no-original");
  assert.deepEqual(calls, ["registrado-no-original"]);

  // Métodos ausentes viram no-ops (antes: TypeError `logger?.trace is not a function`).
  logger.trace("sem-destino");
  logger.debug("sem-destino");
  logger.fatal("sem-destino");

  // O resultado de child() também precisa da superfície completa.
  const child = logger.child({ class: "ns" });
  for (const method of ["trace", "debug", "info", "warn", "error", "fatal", "child"]) {
    assert.equal(typeof child[method], "function", `child().${method} ausente`);
  }
});

test("baileysCompatibleLogger repassa logger completo sem alterações", () => {
  const pinoLike = {
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {},
    fatal() {},
    child() {
      return pinoLike;
    },
  };
  assert.equal(baileysCompatibleLogger(pinoLike), pinoLike);
});

test("baileysCompatibleLogger repassa logger ausente sem alterações", () => {
  assert.equal(baileysCompatibleLogger(null), null);
  assert.equal(baileysCompatibleLogger(undefined), undefined);
});

test("no-ops do logger não escondem falhas de persistência ou do cache", async () => {
  const falhas = {
    async get() {
      throw new Error("falha-de-leitura-persistente");
    },
    async set() {
      throw new Error("falha-de-escrita-persistente");
    },
  };
  const minimal = {
    info() {},
    warn() {},
    error() {},
    child() {
      return minimal;
    },
  };
  const wrappedEscrita = makeCacheableSignalKeyStore(
    falhas,
    baileysCompatibleLogger(minimal),
  );
  await assert.rejects(
    () => wrappedEscrita.set({ session: { falha: new Uint8Array([1]) } }),
    /falha-de-escrita-persistente/,
  );

  // Wrapper novo (cache vazio) para a leitura alcançar o store persistente:
  // no wrapper do Baileys o cache é populado antes do store.set, então uma
  // escrita que falha deixa a chave no cache da mesma instância.
  const wrappedLeitura = makeCacheableSignalKeyStore(
    falhas,
    baileysCompatibleLogger(minimal),
  );
  await assert.rejects(
    () => wrappedLeitura.get("session", ["falha"]),
    /falha-de-leitura-persistente/,
  );
});

test("não restaura sessão secundária sem credenciais válidas", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [
      { connection_id: LEGACY_ID, auto_connect: true },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });

  await runtime.init();
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(sockets.length, 0, "nenhum socket deve ser aberto sem credenciais registradas");
  assert.equal(runtime.metrics.restoreSkipped, 2);
  const second = await stat(join(authDir, "connections", SECOND_ID)).catch(() => null);
  assert.equal(second, null, "o diretório da conexão secundária não deve ser criado sem pareamento");
});

test("não restaura sessão legada órfã quando o banco confirma que a conexão não existe", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: SECOND_ID, auto_connect: true }],
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const protectedIds = [];
  supabase.protectPrimaryConnection = async (id) => {
    protectedIds.push(id);
    return { connection_id: id, protected: true };
  };
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  assert.equal(runtime.sessions.has(LEGACY_ID), false);
  assert.equal(runtime.sessions.has(SECOND_ID), true);
  assert.deepEqual(protectedIds, [], "não tenta proteger um ID principal removido do banco");
  assert.equal(
    supabase.calls.some((call) => call.op === "status" && call.connectionId === LEGACY_ID),
    false,
    "não envia status para uma conexão inexistente",
  );
  assert.equal(runtime.metrics.restoreSkipped, 1);
  await runtime.shutdown();
});

test("restaura a sessão legada registrada na raiz do volume (número principal intacto)", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const status = await runtime.status(LEGACY_ID);
  assert.equal(status.legacy, true);
  assert.equal(status.registered, true);
});

test("não restaura conexão desconectada explicitamente nem auto_connect=false", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [
      { connection_id: LEGACY_ID, auto_connect: false },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });
  await writeFile(join(authDir, "connections", SECOND_ID, SESSION_MARKERS.disabled), "x");

  await runtime.init();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sockets.length, 0);
  assert.equal(runtime.metrics.restoreSkipped, 2);
});

test("pareia uma conexão secundária sem tocar na sessão principal", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [],
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
  });

  const pairingPromise = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const result = await pairingPromise;

  assert.equal(result.code, "ABCD-1234");
  assert.equal(result.connectionId, SECOND_ID);
  assert.deepEqual(sockets[0].pairingRequests, [SECOND_PHONE]);
  assert.equal(
    (await stat(join(authDir, "connections", SECOND_ID))).isDirectory(),
    true,
    "cada conexão tem diretório de autenticação próprio",
  );
  // A conexão principal não recebeu nenhuma escrita de status.
  assert.equal(supabase.calls.some((call) => call.connectionId === LEGACY_ID), false);
});

test("duas solicitações simultâneas de pareamento inicializam o socket uma única vez", async () => {
  const { runtime, sockets, socketOptions } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });

  const first = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  const second = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const [a, b] = await Promise.all([first, second]);

  assert.equal(sockets.length, 1, "connect() concorrente compartilha a mesma promise");
  assert.equal(a.code, b.code);
  assert.deepEqual(
    socketOptions[0].browser,
    Browsers.macOS("Chrome"),
    "novas sessões devem anunciar um navegador reconhecível durante o pareamento por código",
  );
  assert.equal(sockets[0].pairingRequests.length, 1, "um único código é solicitado ao WhatsApp");
});

test("516 no pareamento Business preserva credenciais e interrompe retries automáticos", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const session = runtime.getSession(SECOND_ID);
  await session.connect();
  assert.equal(sockets.length, 1);
  const authStateBeforeClose = session.authState;

  await sockets[0].emit("connection.update", {
    connection: "close",
    lastDisconnect: { error: { output: { statusCode: 516 } } },
  });

  assert.equal(session.disabled, true);
  assert.equal(session.lastCloseCode, 516);
  assert.equal(session.authState, authStateBeforeClose, "auth state deve permanecer disponível");
  assert.equal(await session.readMarker(SESSION_MARKERS.disabled), true);
  assert.equal(sockets.length, 1, "não deve iniciar socket/retry automático");
  assert.ok(
    supabase.calls.some((call) => call.op === "status" && call.status === "error"),
    "a conexão deve ser marcada com erro para exigir ação explícita",
  );
});

test("reutiliza o código durante o cooldown", async () => {
  const { runtime, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const first = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  await waitFor(() => sockets.length === 1);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const firstResult = await first;
  const secondResult = await runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(secondResult.code, firstResult.code);
  assert.equal(secondResult.reused, true);
  assert.equal(sockets[0].pairingRequests.length, 1);
});

test("rejeita pareamento de telefone diferente do cadastrado na conexão", async () => {
  const { runtime, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, MAIN_PHONE),
    (error) => error.code === "phone_mismatch" && error.status === 400,
  );
  assert.equal(sockets.length, 0);
});

test("não apaga credenciais registradas quando o telefone informado não pertence à conexão", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const connectionAuthDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(connectionAuthDir, { registered: true });

  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, MAIN_PHONE, { forceReset: true }),
    (error) => error.code === "phone_mismatch" && error.status === 400,
  );

  const stored = JSON.parse(await readFile(join(connectionAuthDir, "creds.json"), "utf8"));
  assert.equal(stored.registered, true);
  assert.equal(sockets.length, 0);
});

test("nunca pede novo código para sessão já registrada", async () => {
  const { runtime, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const session = runtime.getSession(SECOND_ID);
  session.registered = true;
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "session_already_registered" && error.status === 409,
  );
  assert.equal(sockets.length, 0);
});

test("pareamento interrompido é retomado sem invalidar o número cadastrado", async () => {
  // Primeira tentativa: o socket ainda não está pronto para pedir código.
  const { runtime, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "socket_not_ready" || error.code === "pairing_request_failed",
  );

  // O socket chega a ficar pronto e a retry produz um código válido.
  const retry = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const result = await retry;
  assert.equal(result.code, "ABCD-1234");
  assert.equal(result.connectionId, SECOND_ID);
  // O número cadastrado não foi alterado nem duplicado.
  assert.deepEqual(sockets[0].pairingRequests, [SECOND_PHONE]);
});

test("reconectar uma conta não encerra nem altera a sessão de outra", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    multiSession: true,
    connections: [
      { connection_id: LEGACY_ID, auto_connect: true },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 2), true);
  const mainSocket = sockets[0];

  // Disconecta e reconecta apenas a conta secundária.
  await runtime.disconnect(SECOND_ID);
  await runtime.reconnect(SECOND_ID);
  // sockets: [0] principal (ativa), [1] secundária encerrada, [2] secundária nova.
  assert.equal(await waitFor(() => sockets.length === 3), true, "nova socket da secundária");
  assert.equal(sockets[1].ended, true, "socket antigo da secundária foi encerrado");
  assert.equal(sockets[2].ended, false, "nova socket da secundária está ativa");

  // A sessão principal continua ativa e sem nenhuma escrita de status.
  assert.equal(mainSocket.ended, false);
  assert.equal((await runtime.status(LEGACY_ID)).registered, true);
  const statusWrites = supabase.calls.filter((call) => call.op === "status");
  assert.equal(statusWrites.some((call) => call.connectionId === LEGACY_ID), false);
});

test("exclusão recusada pelo RPC preserva registros relacionados (conversas)", async () => {
  // O serviço chama deleteUnpairedConnection, que pode recusar com
  // connection_has_conversations. O runtime mapeia para um erro explícito e
  // NÃO remove a sessão do mapa nem toca no diretório de autenticação.
  const { runtime, authDir, supabase } = await createRuntime({ connectionId: LEGACY_ID });
  supabase.deleteUnpairedConnection = async () => {
    const error = new Error("connection_has_conversations");
    error.code = "connection_has_conversations";
    throw error;
  };

  await assert.rejects(
    () => runtime.deleteUnpairedRegistration(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "connection_has_conversations" && error.status === 409,
  );
  // A sessão é mantida no mapa (não removida) e o diretório não é tocado:
  // a exclusão só ocorre após a confirmação do RPC.
  assert.equal(runtime.sessions.has(SECOND_ID), true, "sessão mantida na falha do RPC");
  assert.equal(
    await stat(join(authDir, "connections", SECOND_ID)).catch(() => null),
    null,
    "nenhum diretório é criado ou removido na falha",
  );
});

test("desconectar preserva credenciais e não afeta outras conexões", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    multiSession: true,
    connections: [
      { connection_id: LEGACY_ID, auto_connect: true },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 2), true);

  const result = await runtime.disconnect(SECOND_ID);
  assert.equal(result.status, "disconnected");
  assert.equal(result.credentialsPreserved, true);

  const secondSocket = sockets[1];
  const mainSocket = sockets[0];
  assert.equal(secondSocket.ended, true);
  assert.equal(mainSocket.ended, false, "a sessão principal continua ativa");

  await stat(join(authDir, "connections", SECOND_ID, "creds.json"));
  const marker = await readFile(join(authDir, "connections", SECOND_ID, SESSION_MARKERS.disabled), "utf8");
  assert.ok(marker.length > 0);

  const statusWrites = supabase.calls.filter((call) => call.op === "status");
  assert.deepEqual(
    statusWrites.filter((call) => call.connectionId === SECOND_ID).map((call) => call.status),
    ["disconnected"],
  );
  assert.equal(statusWrites.some((call) => call.connectionId === LEGACY_ID), false);

  // Depois da desconexão explícita, a sessão não deve ser restaurada no boot.
  const restarted = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [
      { connection_id: LEGACY_ID, auto_connect: true },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });
  await writeCreds(restarted.authDir, { registered: true });
  await writeCreds(join(restarted.authDir, "connections", SECOND_ID), { registered: true });
  await mkdir(join(restarted.authDir, "connections", SECOND_ID), { recursive: true });
  await writeFile(join(restarted.authDir, "connections", SECOND_ID, SESSION_MARKERS.disabled), "x");
  await restarted.runtime.init();
  assert.equal(await waitFor(() => restarted.sockets.length === 1), true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(restarted.sockets.length, 1, "apenas a conexão principal é restaurada");
});

test("reconectar limpa o marcador de desconexão e reabre o socket", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });
  const session = runtime.getSession(SECOND_ID);
  await session.disconnect();
  assert.equal(await runtime.reconnect(SECOND_ID).then((result) => result.accepted), true);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const marker = await stat(join(authDir, "connections", SECOND_ID, SESSION_MARKERS.disabled)).catch(() => null);
  assert.equal(marker, null);
  assert.equal(
    supabase.calls.filter((call) => call.op === "status" && call.connectionId === SECOND_ID).at(-1).status,
    "pending",
  );
});

test("falha de uma sessão secundária não muda status da principal", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
  });
  await writeCreds(authDir, { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const mainSocket = sockets[0];
  mainSocket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await mainSocket.emit("connection.update", { connection: "open" });

  // Segunda sessão falha isoladamente (sessão não registrada, sem código em uso).
  const secondary = runtime.getSession(SECOND_ID);
  const secondaryConnect = secondary.connect();
  assert.equal(await waitFor(() => sockets.length === 2), true);
  const secondarySocket = sockets[1];
  await secondarySocket.emit("connection.update", {
    connection: "close",
    lastDisconnect: { error: { output: { statusCode: 401 } } },
  });
  await secondaryConnect;

  // A falha da secundária limpa apenas o estado parcial dela.
  assert.equal((await runtime.status(SECOND_ID)).registered, false);
  assert.equal((await runtime.status(LEGACY_ID)).identityRejected, false);

  const statusWrites = supabase.calls.filter((call) => call.op === "status");
  assert.deepEqual(
    statusWrites.filter((call) => call.connectionId === LEGACY_ID).map((call) => call.status),
    ["connected"],
  );
  assert.equal((await runtime.status(LEGACY_ID)).registered, true);
  assert.equal((await runtime.status(LEGACY_ID)).identityRejected, false);
});

test("respeita a lista de conexões gerenciadas pelo deployment", async () => {
  const authDir = await mkdtemp(join(tmpdir(), "wa-runtime-"));
  const sockets = [];
  const runtime = new MultiSessionRuntime({
    config: {
      authDir,
      connectionId: LEGACY_ID,
      multiSession: true,
      enabled: true,
      managedConnectionIds: [LEGACY_ID],
    },
    supabase: createFakeSupabase({
      connections: [
        { connection_id: LEGACY_ID, auto_connect: true },
        { connection_id: SECOND_ID, auto_connect: true },
      ],
      phones: { [SECOND_ID]: SECOND_PHONE },
    }),
    logger: silentLogger,
    resolveVersion: async () => null,
    makeSocket: () => {
      const socket = createFakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sockets.length, 1, "apenas a conexão gerenciada é restaurada");
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "connection_not_managed",
  );
});

test("não restaura conexão secundária cuja sessão tem identidade divergente", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: SECOND_ID, auto_connect: true }],
  });
  const dir = join(authDir, "connections", SECOND_ID);
  await writeCreds(dir, { registered: true });
  await writeFile(join(dir, SESSION_MARKERS.identityRejected), "x");

  await runtime.init();
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.equal(sockets.length, 0, "credenciais de outro número não podem abrir socket");
  // secundária bloqueada por identidade + legada sem credenciais no volume de teste
  assert.equal(runtime.metrics.restoreSkipped, 2);
});

test("divergência de identidade grava marcador só em conexão secundária", async () => {
  const { runtime, authDir } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
  });

  const foreign = { user: { id: "5547911112222@s.whatsapp.net" }, end() {} };
  const secondary = runtime.getSession(SECOND_ID);
  secondary.socket = foreign;
  await secondary.handleOpen(foreign);

  assert.equal(
    (await stat(join(authDir, "connections", SECOND_ID, SESSION_MARKERS.identityRejected))).isFile(),
    true,
    "rejeição persistida evita loop de reconexão com o mesmo par divergente",
  );
  const secondaryStatus = await runtime.status(SECOND_ID);
  assert.equal(secondaryStatus.identityRejected, true);

  const legacy = runtime.getSession(LEGACY_ID);
  legacy.socket = { user: { id: "5547911112223@s.whatsapp.net" }, end() {} };
  await legacy.handleOpen(legacy.socket);
  const legacyMarker = await stat(join(authDir, SESSION_MARKERS.identityRejected)).catch(() => null);
  assert.equal(legacyMarker, null, "o número principal nunca deixa de ser restaurado por cadastro divergente");
});

test("parear uma conexão desconectada remove marcadores antigos", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const dir = join(authDir, "connections", SECOND_ID);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, SESSION_MARKERS.disabled), "x");
  await writeFile(join(dir, SESSION_MARKERS.loggedOut), "x");

  const pairing = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  await waitFor(() => sockets.length === 1);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  await pairing;

  assert.equal(await stat(join(dir, SESSION_MARKERS.disabled)).catch(() => null), null);
  assert.equal(await stat(join(dir, SESSION_MARKERS.loggedOut)).catch(() => null), null);
});

test("pareia a segunda conta, conecta, envia texto e persiste outbound pela sessão correta", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
    connections: [
      { connection_id: LEGACY_ID, auto_connect: true },
      { connection_id: SECOND_ID, auto_connect: true },
    ],
  });
  // Sessão principal com credenciais registradas na raiz do volume.
  await writeCreds(authDir, { registered: true });

  // Sessão principal restaurada e verificada: número principal preservado.
  await runtime.init();
  await waitFor(() => sockets.length === 1);
  const mainSocket = sockets[0];
  mainSocket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await mainSocket.emit("connection.update", { connection: "open" });
  await waitFor(() =>
    supabase.calls.some((c) => c.op === "status" && c.connectionId === LEGACY_ID && c.status === "connected"),
  );

  // Pareamento da segunda conta não afeta a sessão principal.
  const pairingPromise = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  await waitFor(() => sockets.length === 2);
  await sockets[1].emit("connection.update", { connection: "connecting" });
  const pairing = await pairingPromise;
  assert.equal(pairing.code, "ABCD-1234");
  const secondSocket = sockets[1];
  secondSocket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  await secondSocket.emit("connection.update", { connection: "open" });
  await waitFor(() =>
    supabase.calls.some((c) => c.op === "status" && c.connectionId === SECOND_ID && c.status === "connected"),
  );

  // Envio endereçado à conexão secundária usa APENAS o socket dela.
  const outcome = await runtime.send(SECOND_ID, "5547996162733", "Mensagem de teste");
  assert.equal(outcome.messageId, "outbound-1");
  assert.equal(outcome.connectionId, SECOND_ID);
  assert.equal(secondSocket.sentMessages?.length, 1);
  assert.equal(secondSocket.sentMessages[0].jid, "5547996162733@s.whatsapp.net");
  assert.equal(secondSocket.sentMessages[0].payload.text, "Mensagem de teste");
  assert.equal(mainSocket.sentMessages, undefined, "a sessão principal não pode receber o envio");

  const ingestCall = supabase.calls
    .filter((c) => c.op === "ingest" && c.connectionId === SECOND_ID)
    .at(-1);
  assert.ok(ingestCall, "a mensagem enviada deve ser persistida");
  assert.equal(ingestCall.event.direction, "outbound");
  assert.equal(ingestCall.event.content, "Mensagem de teste");
  assert.equal(ingestCall.event.source, "live", "coluna de origem aceita apenas live/history");
  assert.equal(runtime.metrics.outboundSent, 1);
});

test("envio exige sessão conectada e valida destinatário e texto", async () => {
  const { runtime } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });

  await assert.rejects(
    () => runtime.send("nao-e-uuid", "5547996162733", "oi"),
    (error) => error.status === 400 && error.code === "invalid_send_request",
  );
  await assert.rejects(
    () => runtime.send(SECOND_ID, "5547996162733", "   "),
    (error) => error.status === 400 && error.code === "invalid_send_request",
  );
  await assert.rejects(
    () => runtime.send(SECOND_ID, "123", "oi"),
    (error) => error.status === 400 && error.code === "invalid_send_request",
  );
  await assert.rejects(
    () => runtime.send(SECOND_ID, "5547996162733", "oi"),
    (error) => error.status === 409 && error.code === "session_not_connected",
  );

  await runtime.getSession(SECOND_ID).disconnect();
  await assert.rejects(
    () => runtime.send(SECOND_ID, "5547996162733", "oi"),
    (error) => error.status === 409 && error.code === "connection_disabled",
  );
});

test("upsert com requestId persiste apenas mensagens próprias e descarta placeholders", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });

  await runtime.init();
  await waitFor(() => sockets.length === 1);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });
  await waitFor(() =>
    supabase.calls.some((c) => c.op === "status" && c.connectionId === LEGACY_ID && c.status === "connected"),
  );

  await socket.emit("messages.upsert", {
    type: "append",
    requestId: "phone-requested-resend",
    messages: [
      // Placeholder sem conteúdo solicitado pelo aparelho: deve ser ignorado.
      {
        key: { id: "placeholder-1", fromMe: false, remoteJid: "5547996162733@s.whatsapp.net" },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      // Mensagem real enviada por esta conta (ex.: de outro dispositivo).
      {
        key: { id: "own-1", fromMe: true, remoteJid: "5547996162733@s.whatsapp.net" },
        message: { conversation: "Enviado do celular" },
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
    ],
  });

  await waitFor(() =>
    supabase.calls.some((c) => c.op === "ingest" && c.event?.external_message_id === "own-1"),
  );
  const own = supabase.calls.find((c) => c.op === "ingest" && c.event?.external_message_id === "own-1");
  assert.equal(own.event.direction, "outbound");
  assert.equal(own.event.source, "live");
  assert.equal(
    supabase.calls.some((c) => c.op === "ingest" && c.event?.external_message_id === "placeholder-1"),
    false,
    "placeholder sem conteúdo não pode virar mensagem",
  );
  assert.equal(runtime.metrics.liveRequestIdFromMeMessages, 1);
  assert.equal(runtime.metrics.outboundSent, 0, "upsert de upsert não é contado como envio do painel");
});

test("reset exige confirmação para sessão registrada e preserva credenciais sem ela", async () => {
  const { runtime, authDir } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });

  await runtime.init();
  await waitFor(() => {
    const session = runtime.getSession(LEGACY_ID);
    return !session.connecting && session.socket !== null;
  });
  // Sessão registrada E conectada: exige confirmação explícita.
  runtime.getSession(LEGACY_ID).socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };

  await assert.rejects(
    () => runtime.reset(LEGACY_ID),
    (error) => error.status === 409 && error.code === "reset_confirmation_required",
  );
  const preserved = await stat(join(authDir, "creds.json")).catch(() => null);
  assert.ok(preserved, "sem confirm:true nenhuma credencial pode ser apagada");

  const result = await runtime.reset(LEGACY_ID, true);
  assert.equal(result.accepted, true);
  const removed = await stat(join(authDir, "creds.json")).catch(() => null);
  assert.equal(removed, null, "reset confirmado apaga as credenciais desta conexão");
});

test("restaura sessões a partir do contrato ANTIGO de inventário (id/account_type, produção 0016)", async () => {
  // Runtime antigo de produção consome `item.id` e `connection.account_type`.
  // Após aplicar a migration 0018 (superconjunto com id/account_type
  // preservados), o runtime NOVO também deve restaurar a partir de um
  // inventário que só expõe o contrato antigo — caso o deploy do serviço
  // aconteça antes das migrações.
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [
      { id: LEGACY_ID, phone_number: MAIN_PHONE, account_type: "business", connection_status: "connected" },
      { id: SECOND_ID, phone_number: SECOND_PHONE, account_type: "business", connection_status: "connected" },
    ],
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 2), true,
    "contrato antigo sem auto_connect deve restaurar (default true) as duas sessões");
  const legacy = await runtime.status(LEGACY_ID);
  const second = await runtime.status(SECOND_ID);
  assert.equal(legacy.legacy, true);
  assert.equal(legacy.registered, true);
  assert.equal(second.registered, true);
});

test("superconjunto 0018 (connection_id + id/account_type) restaura pelo novo contrato", async () => {
  // Shape produzido pela list_baileys_connections da migration 0018:
  // colunas novas E antigas na mesma linha, apontando para a mesma conexão.
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [
      {
        connection_id: LEGACY_ID,
        phone_number: MAIN_PHONE,
        auto_connect: true,
        connection_status: "connected",
        id: LEGACY_ID,
        account_type: "business",
      },
      {
        connection_id: SECOND_ID,
        phone_number: SECOND_PHONE,
        auto_connect: true,
        connection_status: "connected",
        id: SECOND_ID,
        account_type: "business",
      },
    ],
  });
  await writeCreds(authDir, { registered: true });
  await writeCreds(join(authDir, "connections", SECOND_ID), { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 2), true,
    "superconjunto não deve duplicar nem perder sessões no restore");
  assert.equal(runtime.sessions.size, 2, "connection_id e id iguais representam a mesma conexão");
});


test("exclui apenas cadastro secundário sem credenciais e sem socket", async () => {
  const { runtime, authDir, supabase } = await createRuntime({ connectionId: LEGACY_ID });
  const result = await runtime.deleteUnpairedRegistration(SECOND_ID, SECOND_PHONE);
  assert.deepEqual(result, { connection_id: SECOND_ID, deleted: true });
  assert.deepEqual(supabase.calls.filter((call) => call.op === "delete"), [
    { op: "delete", connectionId: SECOND_ID, expectedPhone: SECOND_PHONE },
  ]);
  assert.equal(runtime.sessions.has(SECOND_ID), false);
  assert.equal(await stat(join(authDir, "connections", SECOND_ID)).catch(() => null), null,
    "a operação não deve criar, remover ou reescrever diretório de autenticação");
});

test("bloqueia exclusão da conexão principal e preserva qualquer credencial existente", async () => {
  const { runtime, authDir, supabase } = await createRuntime({ connectionId: LEGACY_ID });
  await assert.rejects(
    () => runtime.deleteUnpairedRegistration(LEGACY_ID, MAIN_PHONE),
    (error) => error.code === "primary_connection_protected" && error.status === 409,
  );

  const secondDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(secondDir, { registered: true });
  await assert.rejects(
    () => runtime.deleteUnpairedRegistration(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "connection_session_present" && error.status === 409,
  );
  assert.ok(await stat(join(secondDir, "creds.json")), "credenciais devem permanecer intactas");
  assert.equal(supabase.calls.some((call) => call.op === "delete"), false,
    "a RPC service_role não pode ser chamada quando há credenciais");
});

test("bloqueia exclusão enquanto houver socket ou pareamento em andamento", async () => {
  const { runtime, supabase } = await createRuntime({ connectionId: LEGACY_ID });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  await assert.rejects(
    () => runtime.deleteUnpairedRegistration(SECOND_ID, SECOND_PHONE),
    (error) => error.code === "connection_session_busy" && error.status === 409,
  );
  assert.equal(supabase.calls.some((call) => call.op === "delete"), false);
});


test("baixa mídia em segundo plano e a envia ao armazenamento privado", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async (message, mode, options, context) => {
      assert.equal(mode, "stream");
      assert.equal(typeof context.logger.info, "function");
      return Readable.from([Buffer.from("image-part-1"), Buffer.from("-part-2")]);
    },
  });
  const session = runtime.getSession(SECOND_ID);
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-001", fromMe: false },
    messageTimestamp: 1796122800,
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 18, fileName: "foto.jpg" } },
  };

  session.socket = { user: { id: `${SECOND_PHONE}@s.whatsapp.net` } };
  await runtime.ingest(session, [message], "live");
  assert.equal(await waitFor(() => supabase.mediaUploads.length === 1), true);
  assert.equal(supabase.calls.some((call) => call.op === "ingest"), true);
  assert.equal(supabase.mediaUploads[0].connectionId, SECOND_ID);
  assert.equal(supabase.mediaUploads[0].externalMessageId, "MEDIA-001");
  assert.equal(supabase.mediaUploads[0].buffer.toString(), "image-part-1-part-2");
  assert.equal(supabase.mediaUploads[0].metadata.mimeType, "image/jpeg");
});

test("baixa figurinha WebP recebida e a envia ao armazenamento privado", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async (message, mode, options, context) => {
      assert.equal(mode, "stream");
      assert.equal(typeof context.logger.info, "function");
      assert.ok(message.message?.stickerMessage);
      return Readable.from([Buffer.from("webp-sticker-part-1"), Buffer.from("-part-2")]);
    },
  });
  const session = runtime.getSession(SECOND_ID);
  // The media fixture must satisfy the same observed-owner guard as live ingestion.
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "STICKER-MEDIA-001", fromMe: false },
    messageTimestamp: 1796122800,
    message: {
      stickerMessage: {
        mimetype: "image/webp",
        fileLength: 25,
      },
    },
  };

  await runtime.ingest(session, [message], "live");
  assert.equal(await waitFor(() => supabase.mediaUploads.length === 1), true);
  assert.equal(supabase.calls.some((call) => call.op === "ingest"), true);
  assert.equal(supabase.mediaUploads[0].connectionId, SECOND_ID);
  assert.equal(supabase.mediaUploads[0].externalMessageId, "STICKER-MEDIA-001");
  assert.equal(supabase.mediaUploads[0].buffer.toString(), "webp-sticker-part-1-part-2");
  assert.equal(supabase.mediaUploads[0].metadata.mimeType, "image/webp");
  assert.equal(supabase.mediaUploads[0].metadata.filename, "figurinha.webp");
  assert.equal(supabase.mediaUploads[0].metadata.chatJid, "5547991234567@s.whatsapp.net");
});

test("ignora mídia acima do limite sem tentar baixá-la", async () => {
  let downloadCalls = 0;
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      downloadCalls += 1;
      return Readable.from([Buffer.from("too large")]);
    },
  });
  const session = runtime.getSession(SECOND_ID);
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-LARGE", fromMe: false },
    messageTimestamp: 1796122800,
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 26 * 1024 * 1024 } },
  };

  session.socket = { user: { id: `${SECOND_PHONE}@s.whatsapp.net` } };
  await runtime.ingest(session, [message], "live");
  assert.equal(await waitFor(() => supabase.mediaStatuses.length === 1), true);
  assert.equal(downloadCalls, 0);
  assert.equal(supabase.mediaStatuses[0].status, "skipped");
});

test("expõe métricas agregadas da fila de mídia no health", async () => {
  const { runtime } = await createRuntime({ connectionId: LEGACY_ID });
  runtime.mediaQueue.push({ metadata: { mimeType: "image/jpeg" } });
  runtime.activeMediaDownloads = 1;
  runtime.metrics.mediaQueued = 12;
  runtime.metrics.mediaDownloaded = 8;
  runtime.metrics.mediaDownloadFailed = 2;
  runtime.metrics.mediaDownloadSkipped = 1;

  const health = runtime.health();
  assert.equal(health.mediaQueueDepth, 1);
  assert.equal(health.activeMediaDownloads, 1);
  assert.equal(health.mediaQueued, 12);
  assert.equal(health.mediaDownloaded, 8);
  assert.equal(health.mediaDownloadFailed, 2);
  assert.equal(health.mediaDownloadSkipped, 1);
  assert.equal(JSON.stringify(health).includes("image/jpeg"), false,
    "health não deve expor metadados nem conteúdo de mídia");
});

test("pareamento preserva o motivo técnico original em logs sanitizados (issue #27)", async () => {
  const warnings = [];
  const capturingLogger = {
    info() {},
    warn(...args) {
      warnings.push(args);
    },
    error() {},
    child() {
      return capturingLogger;
    },
  };

  // 1) Falha no lookup de identidade (getConfiguredPhone) → estágio + causa.
  const failing = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
    logger: capturingLogger,
  });
  failing.supabase.getConfiguredPhone = async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  };
  await failing.runtime.init();
  await assert.rejects(
    () => failing.runtime.getSession(LEGACY_ID).requestPairing(MAIN_PHONE),
    (error) => error.code === "identity_lookup_failed",
  );
  const lookupLog = JSON.stringify(warnings.at(-1));
  assert.ok(lookupLog.includes('"stage":"get_configured_phone"'), lookupLog);
  assert.ok(lookupLog.includes('"causeCode":"ECONNREFUSED"'), lookupLog);
  assert.ok(!lookupLog.includes(MAIN_PHONE), "log não pode conter telefone");

  // 2) Falha no requestPairingCode (timeout do stanza) → estágio + errorName.
  warnings.length = 0;
  const { runtime } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [],
    phones: { [LEGACY_ID]: MAIN_PHONE },
    logger: capturingLogger,
  });
  const pairingPromise = runtime.requestPairing(LEGACY_ID, MAIN_PHONE);
  await waitFor(() => runtime.getSession(LEGACY_ID).socket !== null);
  const session = runtime.getSession(LEGACY_ID);
  session.socket.requestPairingCode = async () => {
    throw new DOMException("The operation was timed out", "TimeoutError");
  };
  await session.socket.emit("connection.update", { connection: "connecting" });
  await assert.rejects(
    () => pairingPromise,
    (error) => error.code === "pairing_request_failed",
  );
  const stanzaLog = JSON.stringify(warnings.at(-1));
  assert.ok(stanzaLog.includes('"stage":"request_pairing_code"'), stanzaLog);
  assert.ok(stanzaLog.includes('"errorName":"TimeoutError"'), stanzaLog);
  assert.ok(!stanzaLog.includes(MAIN_PHONE), "log não pode conter telefone");
  assert.ok(!stanzaLog.includes("ABCD-1234"), "log não pode conter código de pareamento");
});


test("sincroniza foto de perfil pela sessão proprietária e respeita cache", async () => {
  const { runtime } = await createRuntime({ connectionId: LEGACY_ID });
  const calls = [];
  runtime.supabase.syncCustomerProfile = async (connectionId, profile) => {
    calls.push({ connectionId, profile });
    return true;
  };
  const socket = {
    async profilePictureUrl(jid, type) {
      assert.equal(jid, `${MAIN_PHONE}@s.whatsapp.net`);
      assert.equal(type, "image");
      return "https://pps.whatsapp.net/v/t61/profile.jpg";
    },
  };
  const session = { connectionId: LEGACY_ID, socket };
  await runtime.syncCustomerProfile(session, {
    customer_phone: `+${MAIN_PHONE}`,
    customer_name: "Cliente WhatsApp",
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    connectionId: LEGACY_ID,
    profile: {
      phone: `+${MAIN_PHONE}`,
      name: "Cliente WhatsApp",
      avatarUrl: "https://pps.whatsapp.net/v/t61/profile.jpg",
    },
  });
  await runtime.syncCustomerProfile(session, {
    customer_phone: `+${MAIN_PHONE}`,
    customer_name: "Cliente WhatsApp",
  });
  assert.equal(calls.length, 1);
});

test("descarta resultado de foto quando o socket da conexão foi substituído", async () => {
  const { runtime } = await createRuntime({ connectionId: LEGACY_ID });
  let resolvePicture;
  const oldSocket = {
    profilePictureUrl() {
      return new Promise((resolve) => {
        resolvePicture = resolve;
      });
    },
  };
  const session = { connectionId: LEGACY_ID, socket: oldSocket };
  let persisted = 0;
  runtime.supabase.syncCustomerProfile = async () => {
    persisted += 1;
    return true;
  };

  const pending = runtime.syncCustomerProfile(session, {
    customer_phone: `+${MAIN_PHONE}`,
    customer_name: "Cliente",
  });
  await waitFor(() => typeof resolvePicture === "function");
  session.socket = { async profilePictureUrl() { return null; } };
  resolvePicture("https://pps.whatsapp.net/old-session.jpg");
  await pending;

  assert.equal(persisted, 0);
  assert.equal(runtime.customerProfileCache.has(`${LEGACY_ID}:${MAIN_PHONE}`), false);
});

test("limita o cache de perfis e remove primeiro as entradas menos recentes", async () => {
  const { runtime } = await createRuntime({ connectionId: LEGACY_ID });
  runtime.supabase.syncCustomerProfile = async () => true;
  const session = {
    connectionId: LEGACY_ID,
    socket: { async profilePictureUrl() { return null; } },
  };

  for (let index = 0; index <= 1_000; index += 1) {
    await runtime.syncCustomerProfile(session, {
      customer_phone: `+${1_000_000_000 + index}`,
      customer_name: null,
    }, true);
  }

  assert.equal(runtime.customerProfileCache.size, 1_000);
  assert.equal(runtime.customerProfileCache.has(`${LEGACY_ID}:1000000000`), false);
  assert.equal(runtime.customerProfileCache.has(`${LEGACY_ID}:1000001000`), true);
});

test("prefere a revisão do WhatsApp Web ao helper de versão do repositório", async () => {
  let liveOptions = null;
  let fallbackCalls = 0;
  const version = await resolveWhatsAppVersion({
    async fetchLiveVersion(options) {
      liveOptions = options;
      return { version: [2, 3000, 1056653580], isLatest: true };
    },
    async fetchBaileysVersion() {
      fallbackCalls += 1;
      return { version: [2, 3000, 1043857760], isLatest: true };
    },
    logger: silentLogger,
  });

  assert.deepEqual(version, [2, 3000, 1056653580]);
  assert.ok(liveOptions?.signal, "a consulta live deve ter timeout");
  assert.equal(fallbackCalls, 0, "a versão de fallback não deve substituir a revisão live");
});

test("usa a versão do repositório quando o endpoint live não confirma uma revisão válida", async () => {
  let fallbackCalls = 0;
  const version = await resolveWhatsAppVersion({
    async fetchLiveVersion() {
      return { version: [2, 3000, 1043857760], isLatest: false };
    },
    async fetchBaileysVersion() {
      fallbackCalls += 1;
      return { version: [2, 3000, 1050000000], isLatest: true };
    },
    logger: silentLogger,
  });

  assert.deepEqual(version, [2, 3000, 1050000000]);
  assert.equal(fallbackCalls, 1);
});

test("retorna null quando nenhuma fonte fornece uma versão utilizável", async () => {
  const version = await resolveWhatsAppVersion({
    async fetchLiveVersion() {
      throw new Error("live endpoint unavailable");
    },
    async fetchBaileysVersion() {
      return { version: [2, 3000], isLatest: false };
    },
    logger: silentLogger,
  });

  assert.equal(version, null);
});

test("aguarda handshake completo (qr) em socket real Baileys antes de pedir código de pareamento", async () => {
  const authDir = await mkdtemp(join(tmpdir(), "wa-real-baileys-"));
  const sockets = [];
  const supabase = createFakeSupabase({ phones: { [SECOND_ID]: SECOND_PHONE } });

  const runtime = new MultiSessionRuntime({
    config: { authDir, connectionId: LEGACY_ID, multiSession: true, enabled: true },
    supabase,
    logger: silentLogger,
    resolveVersion: async () => null,
    makeSocket: (options) => {
      const handlers = new Map();
      const ws = { isOpen: false, isClosed: false, isClosing: false };
      const socket = {
        ws,
        ended: false,
        user: null,
        pairingCallsWhileClosed: 0,
        pairingRequests: [],
        signalRepository: {},
        ev: {
          on(event, handler) {
            handlers.set(event, handler);
          },
        },
        async requestPairingCode(phone) {
          // Espelha o comportamento real do Baileys v7: muta creds.me ANTES de enviar na rede
          // e lança Connection Closed se ws.isOpen ainda for false.
          options.auth.creds.me = { id: `${phone}@s.whatsapp.net`, name: "~" };
          await handlers.get("creds.update")?.(options.auth.creds);
          if (!ws.isOpen) {
            socket.pairingCallsWhileClosed += 1;
            throw new Error("Connection Closed");
          }
          socket.pairingRequests.push(phone);
          return "REAL-7788";
        },
        end() {
          socket.ended = true;
          ws.isOpen = false;
          ws.isClosed = true;
        },
        emit(event, payload) {
          return handlers.get(event)?.(payload);
        },
      };
      sockets.push(socket);
      // Como no Baileys real (`process.nextTick`), emite `connecting` antes de `ws.isOpen`.
      process.nextTick(() => {
        void socket.emit("connection.update", { connection: "connecting" });
      });
      setTimeout(() => {
        ws.isOpen = true;
        void socket.emit("connection.update", { qr: "2@pair-device-ref" });
      }, 60);
      return socket;
    },
  });

  const result = await runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(result.code, "REAL-7788");
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].pairingCallsWhileClosed, 0, "nunca deve pedir código antes do handshake Noise/QR");
  assert.deepEqual(sockets[0].pairingRequests, [SECOND_PHONE]);
});

test("parear diretamente após disconnect em memória funciona sem exigir reconnect prévio", async () => {
  const { runtime, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });

  await runtime.disconnect(SECOND_ID);
  assert.equal((await runtime.status(SECOND_ID)).explicitlyDisconnected, true);

  const pairing = runtime.requestPairing(SECOND_ID, SECOND_PHONE);
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const result = await pairing;

  assert.equal(result.code, "ABCD-1234");
  assert.equal((await runtime.status(SECOND_ID)).explicitlyDisconnected, false);
});

test("forceReset preserva sessão secundária registrada válida mesmo quando desconectada", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const secondDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(secondDir, { registered: true });
  await runtime.disconnect(SECOND_ID);

  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE, { forceReset: true }),
    (error) => error.code === "session_already_registered" && error.status === 409,
  );

  const preserved = JSON.parse(await readFile(join(secondDir, "creds.json"), "utf8"));
  assert.equal(preserved.registered, true, "sessão registrada desconectada válida nunca deve ser apagada por forceReset");
  assert.equal(sockets.length, 0);
});

test("forceReset nunca apaga a sessão principal (legacy), mesmo desconectada e marcada com loggedOut", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
  });
  await writeCreds(authDir, { registered: true });
  await writeFile(join(authDir, SESSION_MARKERS.loggedOut), new Date().toISOString(), "utf8");
  await runtime.disconnect(LEGACY_ID);

  await assert.rejects(
    () => runtime.requestPairing(LEGACY_ID, MAIN_PHONE, { forceReset: true }),
    (error) => error.code === "session_already_registered" && error.status === 409,
  );

  const preserved = JSON.parse(await readFile(join(authDir, "creds.json"), "utf8"));
  assert.equal(preserved.registered, true, "sessão principal nunca pode ser limpa automaticamente no pareamento");
  assert.equal(sockets.length, 0);
});

test("forceReset só limpa sessão secundária invalidada após validar telefone, e protege sessão ativa", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
  });
  const secondDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(secondDir, { registered: true });
  await writeFile(join(secondDir, SESSION_MARKERS.loggedOut), new Date().toISOString(), "utf8");

  // Telefone divergente não pode apagar nem mesmo credenciais invalidadas.
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, MAIN_PHONE, { forceReset: true }),
    (error) => error.code === "phone_mismatch" && error.status === 400,
  );
  assert.ok(await stat(join(secondDir, "creds.json")).catch(() => null));

  // Sem forceReset explícito, sessão registrada invalidada exige decisão explícita.
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE, { forceReset: false }),
    (error) => error.code === "session_already_registered" && error.status === 409,
  );

  // Com forceReset explícito em sessão secundária desconectada E invalidada: limpa e gera código.
  const pairing = runtime.requestPairing(SECOND_ID, SECOND_PHONE, { forceReset: true });
  assert.equal(await waitFor(() => sockets.length === 1), true);
  await sockets[0].emit("connection.update", { connection: "connecting" });
  const result = await pairing;
  assert.equal(result.code, "ABCD-1234");

  // Se a sessão estiver conectada e autenticada ao vivo, nunca derruba a conexão ativa.
  const session = runtime.getSession(SECOND_ID);
  session.registered = true;
  sockets[0].user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  await assert.rejects(
    () => runtime.requestPairing(SECOND_ID, SECOND_PHONE, { forceReset: true }),
    (error) => error.code === "session_already_registered" && error.status === 409,
  );
});

test("falha na redefinição de sessão propaga auth_reset_failed (500) e preserva estado registrado em disco", async () => {
  let failRm = true;
  const { runtime, authDir } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    fsOps: {
      mkdir,
      readdir,
      readFile,
      stat,
      writeFile,
      existsSync: fsExistsSync,
      async rm(target, options) {
        if (failRm) {
          throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
        }
        return rm(target, options);
      },
    },
  });
  const secondDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(secondDir, { registered: true });

  await assert.rejects(
    () => runtime.reset(SECOND_ID, true),
    (error) => error.code === "auth_reset_failed" && error.status === 500,
  );

  const statusAfterFailure = await runtime.status(SECOND_ID);
  assert.equal(statusAfterFailure.registered, true, "estado registrado deve permanecer consistente após falha de I/O");
  assert.equal(runtime.getSession(SECOND_ID).authResetInProgress, false);

  failRm = false;
  const recovered = await runtime.reset(SECOND_ID, true);
  assert.equal(recovered.accepted, true);
  await runtime.shutdown();
});

test("redefinição confirmada da sessão principal preserva diretórios de conexões secundárias", async () => {
  const { runtime, authDir } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
  });
  await writeCreds(authDir, { registered: true });
  const secondDir = join(authDir, "connections", SECOND_ID);
  await writeCreds(secondDir, { registered: true });

  const result = await runtime.reset(LEGACY_ID, true);
  assert.equal(result.accepted, true);
  assert.equal(await stat(join(authDir, "creds.json")).catch(() => null), null);
  const secondCreds = JSON.parse(await readFile(join(secondDir, "creds.json"), "utf8"));
  assert.equal(secondCreds.registered, true, "reset da sessão principal nunca deve apagar conexões secundárias");
  await runtime.shutdown();
});

test("sincroniza nomes recebidos no histórico e nos eventos de contato, resolvendo LIDs", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });

  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  socket.signalRepository.lidMapping = {
    async getPNForLID(lid) {
      if (lid === "opaque-contact@lid") return "5547991112222@s.whatsapp.net";
      if (lid === "opaque-chat@lid") return "5547990008888@s.whatsapp.net";
      return null;
    },
  };
  await socket.emit("connection.update", { connection: "open" });

  await socket.emit("messaging-history.set", {
    messages: [],
    contacts: [
      {
        id: "5547990001111@s.whatsapp.net",
        name: "Nome salvo na agenda",
        verifiedName: "Empresa verificada",
        notify: "Nome público",
      },
      {
        id: "5547990002222@s.whatsapp.net",
        verifiedName: "Empresa verificada",
        notify: "Nome público",
      },
      {
        id: "opaque-contact@lid",
        notify: "Contato identificado por LID",
      },
      {
        id: "5547990003333@s.whatsapp.net",
        name: "+55 (47) 99999-3333",
      },
      {
        id: "5547990004444@s.whatsapp.net",
        name: "   ",
      },
    ],
    chats: [
      { id: "5547990006666@s.whatsapp.net", name: "Nome vindo do histórico de chats" },
      { id: "opaque-chat@lid", name: "Nome do chat por LID" },
      { id: "120363012345678901@g.us", name: "Grupo não deve virar contato" },
    ],
    syncType: "INITIAL_BOOTSTRAP",
    isLatest: true,
    progress: 100,
  });

  let calls = supabase.calls.filter((call) => call.op === "syncContactNames");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    op: "syncContactNames",
    connectionId: LEGACY_ID,
    contacts: [
      { phone_number: "+5547990001111", display_name: "Nome salvo na agenda" },
      { phone_number: "+5547990002222", display_name: "Empresa verificada" },
      { phone_number: "+5547991112222", display_name: "Contato identificado por LID" },
      { phone_number: "+5547990006666", display_name: "Nome vindo do histórico de chats" },
      { phone_number: "+5547990008888", display_name: "Nome do chat por LID" },
    ],
  });

  await socket.emit("contacts.upsert", [
    { id: "5547990005555@s.whatsapp.net", notify: "Novo contato" },
  ]);
  await socket.emit("contacts.update", [
    { id: "opaque-contact@lid", notify: "Nome atualizado" },
  ]);
  await socket.emit("chats.upsert", [
    { id: "5547990007777@s.whatsapp.net", name: "Nome via chats.upsert" },
  ]);
  await socket.emit("chats.update", [
    { id: "opaque-contact@lid", name: "Nome via chats.update" },
  ]);

  calls = supabase.calls.filter((call) => call.op === "syncContactNames");
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[1].contacts, [
    { phone_number: "+5547990005555", display_name: "Novo contato" },
  ]);
  assert.deepEqual(calls[2].contacts, [
    { phone_number: "+5547991112222", display_name: "Nome atualizado" },
  ]);
  assert.deepEqual(calls[3].contacts, [
    { phone_number: "+5547990007777", display_name: "Nome via chats.upsert" },
  ]);
  assert.deepEqual(calls[4].contacts, [
    { phone_number: "+5547991112222", display_name: "Nome via chats.update" },
  ]);
  assert.equal(runtime.metrics.contactsReceived, 12);
  assert.equal(runtime.metrics.contactNamesUpdated, 9);
  assert.equal(runtime.metrics.contactSyncFailed, 0);
  await runtime.shutdown();
});

test("sincroniza pushName de mensagens diretas em segundo plano e ignora grupos", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: MAIN_PHONE + "@s.whatsapp.net" };
  await socket.emit("connection.update", { connection: "open" });

  await socket.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: { id: "direct-push-name", remoteJid: "5547991234567@s.whatsapp.net", fromMe: false },
        pushName: "Nome exibido no WhatsApp",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: "Olá" },
      },
      {
        key: { id: "group-push-name", remoteJid: "120363012345678901@g.us", participant: "5547991234567@s.whatsapp.net", fromMe: false },
        pushName: "Nome de grupo",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: "Mensagem no grupo" },
      },
    ],
  });

  assert.equal(await waitFor(() => supabase.calls.some((call) => call.op === "syncContactNames")), true);
  const sync = supabase.calls.find((call) => call.op === "syncContactNames");
  assert.deepEqual(sync.contacts, [
    { phone_number: "+5547991234567", display_name: "Nome exibido no WhatsApp" },
  ]);
  assert.equal(supabase.calls.filter((call) => call.op === "ingest").length, 2, "both direct and group messages remain ingested");
  await runtime.shutdown();
});

test("ingere mensagens de grupos e listas de transmissão sem criar clientes fictícios", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });
  await waitFor(() =>
    supabase.calls.some((call) => call.op === "status" && call.status === "connected"),
  );

  await socket.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: {
          id: "group-message-1",
          remoteJid: "120363012345678901@g.us",
          participant: "5547991112222@s.whatsapp.net",
          fromMe: false,
        },
        pushName: "Ana",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: "Mensagem no grupo" },
      },
      {
        key: {
          id: "broadcast-message-1",
          remoteJid: "1234567890@broadcast",
          fromMe: false,
        },
        pushName: "Bruno",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: "Mensagem da transmissão" },
      },
      {
        key: {
          id: "shared-media-id",
          remoteJid: "120363012345678901@g.us",
          participant: "5547991112222@s.whatsapp.net",
          fromMe: false,
        },
        pushName: "Ana",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { imageMessage: { mimetype: "image/jpeg", fileName: "grupo.jpg" } },
      },
      {
        key: {
          id: "shared-media-id",
          remoteJid: "1234567890@broadcast",
          fromMe: false,
        },
        pushName: "Bruno",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { imageMessage: { mimetype: "image/jpeg", fileName: "transmissao.jpg" } },
      },
      {
        key: {
          id: "status-message-1",
          remoteJid: "status@broadcast",
          fromMe: false,
        },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: "Status não é conversa" },
      },
    ],
  });

  assert.equal(await waitFor(() => supabase.calls.filter((call) => call.op === "ingest").length === 4), true);
  const ingested = supabase.calls.filter((call) => call.op === "ingest").map((call) => call.event);
  const group = ingested.find((event) => event.external_message_id === "group-message-1");
  const broadcast = ingested.find((event) => event.external_message_id === "broadcast-message-1");
  assert.equal(group.chat_type, "group");
  assert.equal(group.chat_jid, "120363012345678901@g.us");
  assert.equal(group.chat_name, "Grupo de teste");
  assert.equal(group.customer_phone, null);
  assert.equal(group.sender_jid, "5547991112222@s.whatsapp.net");
  assert.equal(group.sender_name, "Ana");
  assert.equal(broadcast.chat_type, "broadcast");
  assert.equal(broadcast.chat_jid, "1234567890@broadcast");
  assert.equal(broadcast.chat_name, "Lista de transmissão");
  assert.equal(broadcast.customer_phone, null);
  assert.equal(await waitFor(() => supabase.mediaUploads.length === 2), true);
  assert.deepEqual(
    supabase.mediaUploads.map((upload) => upload.metadata.chatJid).sort(),
    ["120363012345678901@g.us", "1234567890@broadcast"],
  );
  assert.equal(await waitFor(() => runtime.metrics.mediaDownloaded === 2), true);

  await socket.emit("messaging-history.set", {
    messages: [{
      key: {
        id: "group-history-message-1",
        remoteJid: "120363012345678901@g.us",
        participant: "5547991112222@s.whatsapp.net",
        fromMe: false,
      },
      pushName: "Ana",
      messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: "Mensagem recuperada do histórico" },
    }],
    contacts: [],
    syncType: "RECENT",
    isLatest: true,
  });
  assert.equal(await waitFor(() => supabase.calls.filter((call) => call.op === "ingest").length === 5), true);
  const historyEvent = supabase.calls
    .filter((call) => call.op === "ingest")
    .map((call) => call.event)
    .find((event) => event.external_message_id === "group-history-message-1");
  assert.equal(historyEvent.chat_type, "group");
  assert.equal(historyEvent.source, "history");

  assert.equal(
    ingested.some((event) => event.external_message_id === "status-message-1"),
    false,
    "status@broadcast nunca pode virar conversa",
  );
  await runtime.shutdown();
});

async function removeRecoveryFiles(authDir) {
  await Promise.all([authDir, `${authDir}/.ingestion`, `${authDir}/.outbound`].map((path) => rm(path, { recursive: true, force: true })));
}
function recoveryMessage(id, overrides = {}) {
  return { key: { id, fromMe: false, remoteJid: "5511999999999@s.whatsapp.net", ...overrides.key },
    message: { conversation: "synthetic recovery fixture" }, messageTimestamp: 1796256000, ...overrides };
}

test("batch inteiro é durável antes da primeira RPC; falha inbound/history recupera após reinício", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  session.socket = socket;
  let first = true;
  supabase.ingest = async () => {
    if (first) {
      first = false;
      assert.equal((await readdir(`${authDir}/.ingestion`)).filter((name) => name.endsWith(".wal")).length, 3);
    }
    throw new Error("synthetic Supabase outage");
  };
  const rows = new Set();
  let restarted;
  try {
    await runtime.ingest(session, [recoveryMessage("late", { messageTimestamp: 1796256010 }), recoveryMessage("early"), recoveryMessage("third")], "history");
    assert.equal(runtime.journal.pending, 3);
    await runtime.shutdown();
    restarted = new MultiSessionRuntime({ config: runtime.config, logger: silentLogger, supabase: {
      async getConfiguredPhone() { return SECOND_PHONE; },
      async ingest(id, event) {
        assert.equal(id, SECOND_ID);
        assert.equal(event.source, "history");
        assert.equal(event.chat_jid, "5511999999999@s.whatsapp.net");
        rows.add(event.external_message_id);
      },
    } });
    restarted.journal.now = () => Date.now() + 400_000;
    await restarted.journal.flush();
    assert.equal(rows.size, 3);
    assert.equal(restarted.journal.pending, 0);
    assert.equal(restarted.journal.recovered, 3);
  } finally { await runtime.shutdown(); await restarted?.shutdown(); await removeRecoveryFiles(authDir); }
});

test("requestId com conteúdo real inclui inbound e mensagens de outros dispositivos, sem perder IDs", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  session.socket = socket;
  session.attach(socket, { creds: {} }, async () => {});
  try {
    const batch = [recoveryMessage("inbound-resend"), recoveryMessage("other-device", { key: { id: "other-device", fromMe: true, remoteJid: "5511999999999:7@s.whatsapp.net" } })];
    await socket.emit("messages.upsert", { type: "notify", requestId: "synthetic-resend", messages: batch });
    const events = supabase.calls.filter((call) => call.op === "ingest").map((call) => call.event);
    const eventsById = new Map(events.map((event) => [event.external_message_id, event]));
    assert.deepEqual([...eventsById.keys()].sort(), ["inbound-resend", "other-device"]);
    assert.equal(eventsById.get("inbound-resend")?.direction, "inbound");
    assert.equal(eventsById.get("other-device")?.direction, "outbound");
    assert(eventsById.size === 2, "cada evento deve aparecer exatamente uma vez");
    assert([...eventsById.values()].every((event) => event.chat_jid === "5511999999999@s.whatsapp.net"));
    assert.equal(runtime.journal.pending, 0);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("LID sem PN permanece no journal até o mapping ficar disponível", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  try {
    await runtime.ingest(session, [recoveryMessage("lid-pending", { key: { id: "lid-pending", remoteJid: "123456@lid", fromMe: false } })], "live");
    assert.equal(runtime.journal.pending, 1);
    session.socket.signalRepository.lidMapping = { async getPNForLID() { return "5511999999999:9@s.whatsapp.net"; } };
    runtime.journal.now = () => Date.now() + 400_000;
    await runtime.journal.flush();
    assert.equal(runtime.journal.pending, 0);
    const event = supabase.calls.find((call) => call.op === "ingest").event;
    assert.equal(event.external_message_id, "lid-pending");
    assert.equal(event.customer_phone, "+5511999999999");
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("WhatsApp ACK returns after durable receipt; Supabase persistence recovers without resend", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: "synthetic-owner" };
  session.socket = socket;
  supabase.ingest = async () => { throw new Error("synthetic DB outage"); };
  const options = { requestId: "303311c6-34d2-49d0-a2f7-b8cd9b22f632" };
  const receiptId = journalId(SECOND_ID, options.requestId);
  let restarted;
  try {
    const result = await runtime.send(SECOND_ID, "5511999999999", "synthetic outbound", options);
    assert.equal(result.messageId, "outbound-1");
    assert.equal(socket.sentMessages.length, 1);
    assert.equal(runtime.journal.pending, 1);
    const receipt = await runtime.outboundReceipts.read(receiptId);
    assert.equal(receipt.state, "delivered", "resposta só deve sair depois de o recibo local estar durável");
    assert.equal(receipt.connectionId, SECOND_ID);

    await runtime.shutdown();
    const persisted = [];
    restarted = new MultiSessionRuntime({
      config: runtime.config,
      logger: silentLogger,
      supabase: { async ingest(id, event) { persisted.push(event.external_message_id); } },
    });
    // Simulate restart after the WhatsApp receipt was saved and the first DB
    // attempt failed. Recovery re-stages the receipt and never calls WhatsApp.
    assert.equal(await restarted.recoverDeliveredOutboundReceipts(), 1);
    restarted.journal.now = () => Date.now() + 400_000;
    await restarted.journal.flush();
    assert.equal(restarted.journal.pending, 0);
    let nextReceipt = await restarted.outboundReceipts.read(receiptId);
    const receiptDeadline = Date.now() + 2_000;
    while (nextReceipt.state !== "persisted" && Date.now() < receiptDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      nextReceipt = await restarted.outboundReceipts.read(receiptId);
    }
    assert.equal(nextReceipt.state, "persisted");
    const next = restarted.getSession(SECOND_ID);
    next.socket = createFakeSocket();
    const duplicate = await restarted.send(SECOND_ID, "5511999999999", "synthetic outbound", options);
    assert.equal(duplicate.messageId, "outbound-1");
    assert.equal(duplicate.duplicate, true);
    assert.equal(next.socket.sentMessages, undefined);
    assert.deepEqual(persisted, ["outbound-1"]);
  } finally { await runtime.shutdown(); await restarted?.shutdown(); await removeRecoveryFiles(authDir); }
});

test("envio não espera a resposta lenta do banco depois de o WhatsApp confirmar", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: "synthetic-owner" };
  session.socket = socket;
  const options = { requestId: "403311c6-34d2-49d0-a2f7-b8cd9b22f632" };
  const receiptId = journalId(SECOND_ID, options.requestId);
  let releaseIngest;
  let ingestStarted = false;
  supabase.ingest = async () => {
    ingestStarted = true;
    await new Promise((resolve) => { releaseIngest = resolve; });
  };

  try {
    const result = await runtime.send(SECOND_ID, "5511999999999", "mensagem com banco lento", options);
    assert.equal(result.messageId, "outbound-1");
    assert.equal(socket.sentMessages.length, 1);
    assert.equal(await waitFor(() => ingestStarted && typeof releaseIngest === "function"), true);
    assert.equal(runtime.journal.pending, 1);
    const pendingReceipt = await runtime.outboundReceipts.read(receiptId);
    assert.equal(pendingReceipt.state, "delivered");

    releaseIngest();
    const persistedReceipt = await waitForReceiptState(runtime.outboundReceipts, receiptId, "persisted");
    assert.ok(persistedReceipt, "a conclusão do WAL deve atualizar o recibo para persisted");
    assert.equal(runtime.journal.pending, 0);
  } finally {
    releaseIngest?.();
    await runtime.shutdown();
    await removeRecoveryFiles(authDir);
  }
});

test("resultado outbound ambíguo mantém claim, mesmo erro não-timeout; outro payload é rejeitado", async () => {
  const { runtime, authDir } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: "synthetic-owner" };
  let sends = 0;
  socket.sendMessage = async () => { sends += 1; throw new Error("connection lost after transmission"); };
  session.socket = socket;
  const options = { requestId: "303311c6-34d2-49d0-a2f7-b8cd9b22f632" };
  try {
    await assert.rejects(runtime.send(SECOND_ID, "5511999999999", "synthetic", options));
    await assert.rejects(runtime.send(SECOND_ID, "5511999999999", "synthetic", options), (error) => error.code === "send_pending");
    await assert.rejects(runtime.send(SECOND_ID, "5511888888888", "synthetic", options), (error) => error.code === "request_payload_mismatch");
    assert.equal(sends, 1);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("reconciliação recente solicita histórico sem reenviar; resposta requestId entra como history", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  session.socket = socket;
  session.attach(socket, { creds: {} }, async () => {});
  const requests = [];
  socket.fetchMessageHistory = async (...args) => { requests.push(args); return `history-${requests.length}`; };
  try {
    const latest = recoveryMessage("latest-after-reconnect");
    await session.reconcileRecentHistory([latest]);
    await session.reconcileRecentHistory([latest]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0][0], 100);
    assert.equal(requests[0][1].id, latest.key.id);
    const missed = recoveryMessage("missed-while-disconnected", { messageTimestamp: 1796255900 });
    await socket.emit("messages.upsert", { type: "append", requestId: "history-1", messages: [missed] });
    const saved = supabase.calls.find((call) => call.op === "ingest");
    assert.equal(saved.event.source, "history");
    assert.equal(saved.event.external_message_id, "missed-while-disconnected");
    assert.equal(socket.sentMessages, undefined);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("envia mídia (PDF/áudio/vídeo) com idempotência durável, preserva chatJid e deduplica retries", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  const requestId = "33333333-3333-4333-8333-333333333333";
  const pdfBase64 = Buffer.from("%PDF-1.7\nproposta comercial").toString("base64");

  const first = await runtime.sendMedia(LEGACY_ID, "5547991112222", {
    base64: pdfBase64,
    mimeType: "application/pdf",
    filename: "proposta.pdf",
    caption: "Segue proposta",
    requestId,
  });
  assert.equal(first.messageId, "outbound-1");
  assert.equal(first.mediaStored, true);
  assert.equal(first.duplicate, undefined);
  assert.equal(socket.sentMessages.length, 1);
  assert.equal(supabase.mediaUploads.length, 1);
  assert.equal(supabase.mediaUploads[0].metadata.chatJid, "5547991112222@s.whatsapp.net");
  assert.equal(supabase.mediaUploads[0].metadata.filename, "proposta.pdf");

  // Retry com a mesma requestId e payload idêntico não reenvia no socket
  const duplicate = await runtime.sendMedia(LEGACY_ID, "5547991112222", {
    base64: pdfBase64,
    mimeType: "application/pdf",
    filename: "proposta.pdf",
    caption: "Segue proposta",
    requestId,
  });
  assert.equal(duplicate.messageId, "outbound-1");
  assert.equal(duplicate.duplicate, true);
  assert.equal(socket.sentMessages.length, 1);

  // Mesma requestId com payload divergente retorna conflito 409
  await assert.rejects(
    () =>
      runtime.sendMedia(LEGACY_ID, "5547991112222", {
        base64: pdfBase64,
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        caption: "Outra legenda",
        requestId,
      }),
    (err) => err.code === "media_request_payload_mismatch" && err.status === 409,
  );

  // Mesma requestId para OUTRO destinatário também é rejeitada como payload divergente
  await assert.rejects(
    () =>
      runtime.sendMedia(LEGACY_ID, "5547998887777", {
        base64: pdfBase64,
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        caption: "Segue proposta",
        requestId,
      }),
    (err) => err.code === "media_request_payload_mismatch" && err.status === 409,
  );

  // Falha ambígua após chamar socket.sendMessage preserva claim pending (impede reenvio cego)
  const ambiguousReqId = "77777777-7777-4777-8777-777777777777";
  const origSendMessage = socket.sendMessage;
  socket.sendMessage = async () => {
    throw new Error("socket_reset_after_write");
  };
  await assert.rejects(
    () =>
      runtime.sendMedia(LEGACY_ID, "5547991112222", {
        base64: pdfBase64,
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        caption: "Segue proposta",
        requestId: ambiguousReqId,
      }),
    (err) => err.code === "send_media_failed" && err.status === 502,
  );
  socket.sendMessage = origSendMessage;
  await assert.rejects(
    () =>
      runtime.sendMedia(LEGACY_ID, "5547991112222", {
        base64: pdfBase64,
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        caption: "Segue proposta",
        requestId: ambiguousReqId,
      }),
    (err) => err.code === "media_request_in_progress" && err.status === 409,
  );

  // Baixa documentos inbound (incluindo grupos) preservando chatJid
  await socket.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: {
          id: "inbound-doc-group-1",
          remoteJid: "120363012345678901@g.us",
          participant: "5547991112222@s.whatsapp.net",
          fromMe: false,
        },
        pushName: "Cliente",
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: {
          documentMessage: {
            mimetype: "application/pdf",
            fileName: "contrato.pdf",
            fileLength: 5,
          },
        },
      },
    ],
  });
  assert.equal(await waitFor(() => supabase.mediaUploads.length === 2), true);
  assert.equal(supabase.mediaUploads[1].externalMessageId, "inbound-doc-group-1");
  assert.equal(supabase.mediaUploads[1].metadata.chatJid, "120363012345678901@g.us");

  await runtime.shutdown();
});

test("encaminha texto e mídia com contextInfo, marca is_forwarded e respeita idempotência de requestId", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  const originId = "44444444-4444-4444-8444-444444444444";
  const textReqId = "55555555-5555-4555-8555-555555555555";
  const sentText = await runtime.send(LEGACY_ID, "5547993334444", "Mensagem encaminhada", {
    requestId: textReqId,
    isForwarded: true,
    forwardedFromMessageId: originId,
  });
  assert.equal(sentText.messageId, "outbound-1");
  assert.equal(socket.sentMessages[0].payload.contextInfo.isForwarded, true);
  // The forwarded marker is attached only after the async DB insert; sending
  // now confirms the local receipt and must not wait for that RPC.
  assert.equal(await waitFor(() => supabase.forwardedMarks.length === 1), true);
  assert.deepEqual(supabase.forwardedMarks[0], {
    connectionId: LEGACY_ID,
    chatJid: "5547993334444@s.whatsapp.net",
    externalMessageId: "outbound-1",
    forwardedFromMessageId: originId,
  });

  // Retry idempotente do mesmo encaminhamento de texto não duplica envio
  const retryText = await runtime.send(LEGACY_ID, "5547993334444", "Mensagem encaminhada", {
    requestId: textReqId,
    isForwarded: true,
    forwardedFromMessageId: originId,
  });
  assert.equal(retryText.duplicate, true);
  assert.equal(retryText.messageId, "outbound-1");
  assert.equal(socket.sentMessages.length, 1);

  // Encaminhamento de mídia (vídeo MP4) inclui contextInfo e grava vínculo de origem
  const mp4Base64 = Buffer.from("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00").toString("base64");
  const sentVideo = await runtime.sendMedia(LEGACY_ID, "5547993334444", {
    base64: mp4Base64,
    mimeType: "video/mp4",
    filename: "video.mp4",
    caption: "Vídeo encaminhado",
    requestId: "66666666-6666-4666-8666-666666666666",
    isForwarded: true,
    forwardedFromMessageId: originId,
  });
  assert.equal(sentVideo.messageId, "outbound-2");
  assert.equal(socket.sentMessages[1].payload.contextInfo.isForwarded, true);
  assert.equal(await waitFor(() => supabase.forwardedMarks.length === 3), true); // 1 envio + 1 garantia em retry + 1 vídeo
  assert.equal(supabase.forwardedMarks[2].externalMessageId, "outbound-2");

  await runtime.shutdown();
});


test("responde (reply) com quote via options.quoted e persiste replied_to_message_id (#144)", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  const repliedToId = "77777777-7777-7777-8777-777777777777";
  const replyReqId = "88888888-8888-4888-8888-888888888888";
  const sent = await runtime.send(LEGACY_ID, "5547993334444", "Minha resposta", {
    requestId: replyReqId,
    repliedToMessageId: repliedToId,
    quotedMessage: {
      externalMessageId: "3EB0C4F2A1B2C3D4E5F6",
      fromMe: false,
      messageType: "text",
      content: "Mensagem original",
      senderJid: "5547993334444@s.whatsapp.net",
    },
  });
  assert.equal(sent.messageId, "outbound-1");

  // Baileys recebe options.quoted com a mensagem citada reconstruída.
  const sentCall = socket.sentMessages[0];
  assert.ok(sentCall.options, "options deve ser passado ao sendMessage");
  // WhatsApp receives its own external stanza ID, not the local DB UUID.
  assert.equal(sentCall.options.quoted.key.id, "3EB0C4F2A1B2C3D4E5F6");
  assert.notEqual(sentCall.options.quoted.key.id, repliedToId);
  assert.equal(sentCall.options.quoted.key.remoteJid, "5547993334444@s.whatsapp.net");
  assert.equal(sentCall.options.quoted.key.fromMe, false);
  assert.equal(sentCall.options.quoted.key.participant, "5547993334444@s.whatsapp.net");
  assert.equal(sentCall.options.quoted.message.conversation, "Mensagem original");

  // O reply é persistido via markMessageReplied.
  assert.equal(await waitFor(() => supabase.repliedMarks.length === 1), true);
  assert.deepEqual(supabase.repliedMarks[0], {
    connectionId: LEGACY_ID,
    chatJid: "5547993334444@s.whatsapp.net",
    externalMessageId: "outbound-1",
    repliedToMessageId: repliedToId,
  });

  // Retry idempotente do mesmo reply não duplica o envio.
  const retry = await runtime.send(LEGACY_ID, "5547993334444", "Minha resposta", {
    requestId: replyReqId,
    repliedToMessageId: repliedToId,
    quotedMessage: {
      externalMessageId: "3EB0C4F2A1B2C3D4E5F6",
      fromMe: false,
      messageType: "text",
      content: "Mensagem original",
      senderJid: "5547993334444@s.whatsapp.net",
    },
  });
  assert.equal(retry.duplicate, true);
  assert.equal(retry.messageId, "outbound-1");
  assert.equal(socket.sentMessages.length, 1);

  await runtime.shutdown();
});

test("responde sem quote visual (mensagem citada sem conteúdo) não envia quoted", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  // repliedToMessageId sem quotedMessage: envia sem quote (não inventa referência).
  const sent = await runtime.send(LEGACY_ID, "5547993334444", "Sem quote", {
    requestId: "99999999-9999-4999-8999-999999999999",
    repliedToMessageId: "aaaaaaa1-1111-1111-1111-111111111111",
  });
  assert.equal(sent.messageId, "outbound-1");
  assert.equal(socket.sentMessages[0].options, undefined);

  await runtime.shutdown();
});

test("texto web com UUID funciona sobre 0031 mesmo se RPCs de 0033 não existem", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: "synthetic-owner" };
  supabase.claimOutboundTextRequest = async () => { assert.fail("ordinary text must not need 0033"); };
  try {
    const options = { requestId: "303311c6-34d2-49d0-a2f7-b8cd9b22f633" };
    const first = await runtime.send(SECOND_ID, "5511999999999", "synthetic text", options);
    const again = await runtime.send(SECOND_ID, "5511999999999", "synthetic text", options);
    assert.equal(first.messageId, again.messageId);
    assert.equal(session.socket.sentMessages.length, 1);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("mídia já entregue com DB indisponível recupera bytes/claim no restart sem resend", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  session.socket = socket;
  socket.user = { id: "synthetic-owner" };
  const ingest = supabase.ingest;
  supabase.ingest = async () => { throw new Error("synthetic DB outage"); };
  const media = { base64: Buffer.from("%PDF-1.7\nsynthetic").toString("base64"), mimeType: "application/pdf", filename: "synthetic.pdf", requestId: "303311c6-34d2-49d0-a2f7-b8cd9b22f634" };
  let restarted;
  try {
    await assert.rejects(runtime.sendMedia(SECOND_ID, "5511999999999", media), (error) => error.code === "send_media_persist_failed");
    assert.equal(socket.sentMessages.length, 1);
    assert.equal(runtime.journal.pending, 1);
    await runtime.shutdown();
    supabase.ingest = ingest;
    restarted = new MultiSessionRuntime({ config: runtime.config, logger: silentLogger, supabase });
    const next = restarted.getSession(SECOND_ID);
    next.socket = createFakeSocket();
    next.socket.user = { id: "synthetic-owner" };
    await restarted.journal.init();
    const { readdir, readFile } = await import("node:fs/promises");
    const id = (await readdir(restarted.journal.directory)).find((name) => name.endsWith(".wal")).slice(0, -4);
    const record = await restarted.journal.read(id);
    assert.equal(record.payload.completion.mediaRequestId, media.requestId);
    assert(Buffer.isBuffer(record.payload.media.buffer));
    const encrypted = await readFile(restarted.journal.path(id));
    assert(!encrypted.toString().includes("%PDF"));
    await restarted.journal.attempt(id);
    assert.equal(restarted.journal.pending, 0);
    const duplicate = await restarted.sendMedia(SECOND_ID, "5511999999999", media);
    assert.equal(duplicate.duplicate, true);
    assert.equal(next.socket.sentMessages, undefined);
    assert.equal(supabase.mediaUploads.length, 1);
  } finally { await runtime.shutdown(); await restarted?.shutdown(); await removeRecoveryFiles(authDir); }
});

test("preflight de encaminhamento falho antes de sendMessage não prende UUID como envio ambíguo", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  session.socket = socket;
  socket.user = { id: "synthetic-owner" };
  const claim = supabase.claimOutboundTextRequest;
  supabase.claimOutboundTextRequest = async () => { throw Object.assign(new Error("synthetic missing 0033"), { status: 404 }); };
  const options = { requestId: "303311c6-34d2-49d0-a2f7-b8cd9b22f635", isForwarded: true };
  try {
    await assert.rejects(runtime.send(SECOND_ID, "5511999999999", "synthetic forward", options), (error) => error.code === "text_idempotency_unavailable");
    assert.equal(socket.sentMessages, undefined);
    supabase.claimOutboundTextRequest = claim;
    const result = await runtime.send(SECOND_ID, "5511999999999", "synthetic forward", options);
    assert.equal(result.messageId, "outbound-1");
    assert.equal(socket.sentMessages.length, 1);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("gcOutboundReceipts descarta confirmação persistida antigo e preserva envio pendente", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  const receipts = runtime.outboundReceipts;
  await receipts.init();
  const persistedId = journalId(LEGACY_ID, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  await receipts.write(persistedId, {
    hash: "h", state: "persisted",
    event: { chat_jid: "5547991112222@s.whatsapp.net", external_message_id: "persisted-1", is_forwarded: false },
    completion: null,
    createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  });
  const sendingId = journalId(LEGACY_ID, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  await receipts.write(sendingId, { hash: "h", state: "sending", createdAt: new Date().toISOString() });
  await receipts.syncDirectory();
  assert.equal((await readdir(`${authDir}/.outbound`)).filter((s) => s.endsWith(".wal")).length, 2);

  const pruned = await runtime.gcOutboundReceipts({ graceMs: 5 * 60 * 1000 });
  assert.equal(pruned, 1);
  assert.equal(await receipts.read(persistedId, { silent: true }), null);
  assert.notEqual(await receipts.read(sendingId, { silent: true }), null);
  assert.equal((await readdir(`${authDir}/.outbound`)).filter((s) => s.endsWith(".wal")).length, 1);

  await runtime.shutdown();
  await removeRecoveryFiles(authDir);
});

test("envio tipado para grupo e lista de transmissão dispara ao JID canônico", async () => {
  const { runtime, authDir, sockets, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE },
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  await writeCreds(authDir, { registered: true });
  await runtime.init();
  assert.equal(await waitFor(() => sockets.length === 1), true);
  const socket = sockets[0];
  socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  await socket.emit("connection.update", { connection: "open" });

  const GROUP_JID = "120363000000000@g.us";
  const BROADCAST_JID = "5547991234567@broadcast";

  // Grupo: destino tipado via options.target.
  const groupOutcome = await runtime.send(LEGACY_ID, null, "Olá grupo", {
    requestId: "403311c6-34d2-49d0-a2f7-b8cd9b22f641",
    target: { type: "group", jid: GROUP_JID },
  });
  assert.equal(groupOutcome.messageId, "outbound-1");
  assert.equal(socket.sentMessages[0].jid, GROUP_JID);
  assert.equal(groupOutcome.conversationPhone, null, "grupo não tem telefone de cliente");

  // Lista de transmissão.
  const broadcastOutcome = await runtime.send(LEGACY_ID, null, "Olá lista", {
    requestId: "403311c6-34d2-49d0-a2f7-b8cd9b22f642",
    target: { type: "broadcast", jid: BROADCAST_JID },
  });
  assert.equal(broadcastOutcome.messageId, "outbound-2");
  assert.equal(socket.sentMessages[1].jid, BROADCAST_JID);
  assert.equal(broadcastOutcome.conversationPhone, null);

  // Destino inválido (tipo incoerente com JID) é rejeitado antes do disparo.
  const socketCount = socket.sentMessages.length;
  await assert.rejects(
    () => runtime.send(LEGACY_ID, null, "x", {
      requestId: "403311c6-34d2-49d0-a2f7-b8cd9b22f643",
      target: { type: "group", jid: "5547991234567@s.whatsapp.net" },
    }),
    (error) => error.status === 400 && error.code === "invalid_send_request",
  );
  assert.equal(socket.sentMessages.length, socketCount, "nenhum disparo para destino inválido");

  // Retry com a mesma chave e destino não reenvia (recibo durável #87).
  const retry = await runtime.send(LEGACY_ID, null, "Olá grupo", {
    requestId: "403311c6-34d2-49d0-a2f7-b8cd9b22f641",
    target: { type: "group", jid: GROUP_JID },
  });
  assert.equal(retry.duplicate, true);
  assert.equal(retry.messageId, "outbound-1");
  assert.equal(socket.sentMessages.length, 2, "retry não dispara mensagem duplicada");

  await runtime.shutdown();
  await removeRecoveryFiles(authDir);
});

test("live/history require the observed account identity, never a later socket identity", async () => {
  const { runtime, authDir, supabase } = await createRuntime({ phones: { [SECOND_ID]: SECOND_PHONE } });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${MAIN_PHONE}@s.whatsapp.net` };
  // Even stale credentials for the expected account must not override the actual socket owner.
  session.authState = { creds: { me: { id: `${SECOND_PHONE}@s.whatsapp.net` } } };
  try {
    for (const source of ["live", "history"]) {
      await runtime.ingest(session, [recoveryMessage(`wrong-owner-${source}`)], source);
    }
    assert.equal(supabase.calls.filter((call) => call.op === "ingest").length, 0);
    assert.equal(runtime.journal.pending, 2);
    // Reconnecting the right phone cannot legitimize events observed on the wrong phone.
    session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
    runtime.journal.now = () => Date.now() + 400_000;
    await runtime.journal.flush();
    assert.equal(supabase.calls.filter((call) => call.op === "ingest").length, 0);
    assert.equal(runtime.journal.pending, 2);
    await runtime.ingest(session, [recoveryMessage("verified-owner")], "history");
    const saved = supabase.calls.filter((call) => call.op === "ingest");
    assert.equal(saved.length, 1);
    assert.equal(saved[0].connectionId, SECOND_ID);
    assert.equal(saved[0].event.source, "history");
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("unproven old journal records stay pending rather than inheriting the reconnected phone", async () => {
  const { runtime, authDir, supabase } = await createRuntime({ phones: { [SECOND_ID]: SECOND_PHONE } });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  try {
    const raw = recoveryMessage("legacy-origin-unknown");
    await runtime.journal.stage(journalId(SECOND_ID, raw.key.remoteJid, raw.key.id), { connectionId: SECOND_ID, raw, source: "history", origin: "history" });
    await runtime.journal.flush();
    assert.equal(runtime.journal.pending, 1);
    assert.equal(supabase.calls.filter((call) => call.op === "ingest").length, 0);
  } finally { await runtime.shutdown(); await removeRecoveryFiles(authDir); }
});

test("marca MIME inbound não permitido como skipped sem baixar nem bloquear o journal", async () => {
  let downloadCalls = 0;
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      downloadCalls += 1;
      return Readable.from([Buffer.from("<html>not allowed</html>")]);
    },
  });
  const session = runtime.getSession(SECOND_ID);
  // The media fixture must satisfy the same observed-owner guard as live ingestion.
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-HTML-001", fromMe: false },
    messageTimestamp: 1796122800,
    message: {
      documentMessage: {
        mimetype: "text/html",
        fileName: "pagina.html",
        fileLength: 24,
      },
    },
  };

  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(downloadCalls, 0, "MIME não permitido deve ser filtrado antes do download");
    assert.equal(supabase.calls.some((call) => call.op === "ingest"), true);
    assert.equal(supabase.mediaStatuses.at(-1).status, "skipped");
    assert.equal(runtime.journal.pending, 0, "registro de formato não suportado não deve virar retry infinito");
    assert.equal(runtime.metrics.mediaDownloadSkipped, 1);
  } finally {
    await runtime.shutdown();
  }
});

test("marca rejeição permanente do Storage como skipped e mantém o journal saudável", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => Readable.from([Buffer.from("image-bytes")]),
  });
  const session = runtime.getSession(SECOND_ID);
  // The media fixture must satisfy the same observed-owner guard as live ingestion.
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  supabase.uploadMedia = async () => {
    throw Object.assign(new Error("media_upload_failed"), {
      code: "media_upload_failed",
      status: 413,
    });
  };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-413-001", fromMe: false },
    messageTimestamp: 1796122800,
    message: {
      imageMessage: {
        mimetype: "image/jpeg",
        fileLength: 12,
        fileName: "foto.jpg",
      },
    },
  };

  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(supabase.mediaStatuses.at(-1).status, "skipped");
    assert.equal(runtime.journal.pending, 0);
    assert.equal(runtime.metrics.mediaDownloadSkipped, 1);
    assert.equal(runtime.journal.healthy, true);
  } finally {
    await runtime.shutdown();
  }
});

test("mídia sem mediaKey é marcada skipped e removida do WAL sem retry impossível", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      throw Object.assign(new Error("synthetic missing media key"), { output: { statusCode: 500 } });
    },
  });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-NO-KEY", fromMe: false },
    messageTimestamp: 1796122800,
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 18 } },
  };

  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(supabase.mediaStatuses.at(-1).status, "skipped");
    assert.equal(runtime.journal.pending, 0);
    assert.equal(runtime.metrics.mediaDownloadSkipped, 1);
    assert.equal(runtime.metrics.mediaDownloadFailed, 0);
  } finally {
    await runtime.shutdown();
  }
});

test("resposta terminal do WhatsApp encerra retry; falha HTTP genérica permanece recuperável", async () => {
  for (const result of ["NOT_FOUND", "DECRYPTION_ERROR"]) {
    const { runtime, supabase } = await createRuntime({
      connectionId: LEGACY_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
      downloadMedia: async () => {
        throw Object.assign(new Error(`Media re-upload failed by device (${result})`), {
          output: { statusCode: result === "NOT_FOUND" ? 404 : 412 },
        });
      },
    });
    const session = runtime.getSession(SECOND_ID);
    session.socket = createFakeSocket();
    session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
    const message = {
      key: { remoteJid: "5547991234567@s.whatsapp.net", id: `MEDIA-${result}`, fromMe: false },
      messageTimestamp: 1796122800,
      message: { imageMessage: { mimetype: "image/jpeg", fileLength: 18, mediaKey: Buffer.alloc(32) } },
    };
    try {
      await runtime.ingest(session, [message], "history");
      assert.equal(supabase.mediaStatuses.at(-1).status, "skipped");
      assert.equal(runtime.journal.pending, 0);
      assert.equal(runtime.metrics.mediaDownloadSkipped, 1);
    } finally {
      await runtime.shutdown();
    }
  }

  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      throw Object.assign(new Error("temporary media server failure"), { output: { statusCode: 500 } });
    },
  });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-TRANSIENT-500", fromMe: false },
    messageTimestamp: 1796122800,
    message: { imageMessage: { mimetype: "image/jpeg", fileLength: 18, mediaKey: Buffer.alloc(32) } },
  };
  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(supabase.mediaStatuses.at(-1).status, "failed");
    assert.equal(runtime.journal.pending, 1, "falha transitória deve permanecer no WAL para recuperação");
    assert.equal(runtime.metrics.mediaDownloadFailed, 1);
  } finally {
    await runtime.shutdown();
  }
});

test("boot registra a conexão principal como protegida contra exclusão definitiva", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  const protectedIds = [];
  supabase.protectPrimaryConnection = async (id) => {
    protectedIds.push(id);
    return { connection_id: id, protected: true };
  };
  await runtime.init();
  assert.deepEqual(protectedIds, [LEGACY_ID]);
});

test("falha ao registrar a principal no boot não derruba o serviço", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
  });
  supabase.protectPrimaryConnection = async () => { throw new Error("Supabase RPC failed (503)"); };
  await runtime.init();
  assert.equal(await runtime.ensurePrimaryProtected(), false);
});

test("boot mantém conexões marcadas para exclusão bloqueadas após reinício", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    connections: [{ connection_id: SECOND_ID, auto_connect: true }],
  });
  supabase.listDeletingConnectionIds = async () => [{ connection_id: SECOND_ID }];
  await runtime.init();
  assert.equal(runtime.isPurgeLocked(SECOND_ID), true);
  assert.equal(runtime.sessions.has(SECOND_ID), false);
  await runtime.shutdown();
});



test("purge integral processa conexões secundárias antes da principal e valida a lista", async () => {
  const organizationId = "405522e8-56f4-4af5-9bf6-a90cd0e3f754";
  const runtime = new MultiSessionRuntime({
    config: { authDir: "/tmp/cc-org-purge-test", connectionId: LEGACY_ID, multiSession: true, managedConnectionIds: [] },
    supabase: {},
    logger: silentLogger,
  });
  const calls = [];
  const stopped = [];
  runtime.stopSessionForPurge = async (id) => {
    assert.equal(runtime.isPurgeLocked(id), true);
    stopped.push(id);
    return { status: "ok", wasActive: true };
  };
  runtime.purgeConnection = async (id, phone, options) => {
    assert.ok([LEGACY_ID, SECOND_ID].every((target) => runtime.isPurgeLocked(target)));
    calls.push({ id, phone, options });
    return { complete: true };
  };

  const result = await runtime.purgeOrganizationConnections(organizationId, [
    { id: LEGACY_ID, phone_number: `+${MAIN_PHONE}` },
    { id: SECOND_ID, phone_number: `+${SECOND_PHONE}` },
  ]);

  assert.equal(result.complete, true);
  assert.deepEqual(stopped.sort(), [LEGACY_ID, SECOND_ID].sort());
  assert.deepEqual(calls.map((item) => item.id), [SECOND_ID, LEGACY_ID]);
  assert.ok(calls.every((item) => item.options.organizationDeletion === true));

  await assert.rejects(
    () => runtime.purgeOrganizationConnections(organizationId, [
      { id: SECOND_ID, phone_number: `+${SECOND_PHONE}` },
      { id: SECOND_ID, phone_number: `+${SECOND_PHONE}` },
    ]),
    (error) => error.code === "invalid_organization_purge",
  );
  await assert.rejects(
    () => runtime.purgeOrganizationConnections(organizationId, [
      { id: SECOND_ID, phone_number: "telefone-inválido" },
    ]),
    (error) => error.code === "invalid_organization_purge",
  );
});


test("resposta do WhatsApp sem identificador externo persiste idempotência como unknown", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  session.socket = socket;
  let sends = 0;
  socket.sendMessage = async () => {
    sends += 1;
    return {
      key: { fromMe: true, remoteJid: "5511999999999@s.whatsapp.net" },
      message: { conversation: "resposta sem id" },
      messageTimestamp: Math.floor(Date.now() / 1000),
    };
  };
  const options = { requestId: "a03311c6-34d2-49d0-a2f7-b8cd9b22f632" };
  try {
    await assert.rejects(
      session.sendText("5511999999999", "resposta sem id", options),
      (error) => error.code === "send_message_id_missing",
    );
    const claim = supabase.textClaims.get(`${SECOND_ID}:${options.requestId}`);
    assert.equal(claim?.status, "unknown");
    assert.equal(supabase.unknownMarks.length, 1);
    assert.equal(supabase.unknownMarks[0].reason, "message_id_missing");

    await assert.rejects(
      session.sendText("5511999999999", "resposta sem id", options),
      (error) => error.code === "text_request_in_progress",
    );
    assert.equal(sends, 1, "não deve retransmitir quando o WhatsApp não fornece o ID da mensagem");
  } finally {
    await runtime.shutdown();
    await removeRecoveryFiles(authDir);
  }
});

test("timeout pós-envio marca recibo como unknown e eco fromMe reconcilia sem reenvio duplicado", async () => {
  const { runtime, authDir, supabase } = await createRuntime();
  const session = runtime.getSession(SECOND_ID);
  const socket = createFakeSocket();
  socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  session.socket = socket;
  session.attach(socket, { creds: {} }, async () => {});

  let sends = 0;
  socket.sendMessage = async () => {
    sends += 1;
    throw new Error("socket timed out after write");
  };

  const statusUpdates = [];
  supabase.updateMessageStatus = async (connId, extId, status, chatJid) => {
    statusUpdates.push({ connId, extId, status, chatJid });
    return true;
  };

  const options = { requestId: "903311c6-34d2-49d0-a2f7-b8cd9b22f632" };
  const receiptId = journalId(SECOND_ID, options.requestId);
  try {
    await assert.rejects(
      runtime.send(SECOND_ID, "5511999999999", "Texto com timeout pós-disparo", options),
      (err) => err.code === "send_failed" && err.details?.outcomeState === "unknown",
    );
    const unknownReceipt = await runtime.outboundReceipts.read(receiptId);
    assert.equal(unknownReceipt.state, "unknown");
    await assert.rejects(
      runtime.send(SECOND_ID, "5511999999999", "Texto com timeout pós-disparo", options),
      (err) => err.code === "send_pending" && err.details?.outcomeState === "unknown",
    );

    // Simula o WhatsApp entregando o eco fromMe da mensagem que havia dado timeout
    await socket.emit("messages.upsert", {
      type: "notify",
      messages: [
        {
          key: { remoteJid: "5511999999999@s.whatsapp.net", id: "WA-ECHO-777", fromMe: true },
          messageTimestamp: Math.floor(Date.now() / 1000),
          message: { conversation: "Texto com timeout pós-disparo" },
        },
      ],
    });
    assert.equal(await waitFor(() => runtime.metrics.outboundEchoReconciled === 1), true);

    const reconciledRetry = await runtime.send(SECOND_ID, "5511999999999", "Texto com timeout pós-disparo", options);
    assert.equal(reconciledRetry.duplicate, true);
    assert.equal(reconciledRetry.messageId, "WA-ECHO-777");
    assert.equal(sends, 1, "jamais deve retransmitir ao WhatsApp após reconciliação por eco");

    // Simula ACK de entrega/leitura em messages.update
    await socket.emit("messages.update", [
      {
        key: { remoteJid: "5511999999999@s.whatsapp.net", id: "WA-ECHO-777", fromMe: true },
        update: { status: 4 },
      },
    ]);
    assert.equal(await waitFor(() => statusUpdates.some((item) => item.status === "read")), true);
    assert.deepEqual(statusUpdates.find((item) => item.status === "read"), {
      connId: SECOND_ID,
      extId: "WA-ECHO-777",
      status: "read",
      chatJid: "5511999999999@s.whatsapp.net",
    });
  } finally {
    await runtime.shutdown();
    await removeRecoveryFiles(authDir);
  }
});

test("lease distribuído impede split-brain entre réplicas e permite handoff limpo após release", async () => {
  const authDirA = await mkdtemp(join(tmpdir(), "wa-lease-a-"));
  const authDirB = await mkdtemp(join(tmpdir(), "wa-lease-b-"));
  await writeCreds(authDirA, { registered: true });
  await writeCreds(authDirB, { registered: true });

  let currentHolder = null;
  let epoch = 0;
  function makeLeaseSupabase() {
    const base = createFakeSupabase({
      connections: [{ connection_id: LEGACY_ID, auto_connect: true }],
      phones: { [LEGACY_ID]: MAIN_PHONE },
    });
    return {
      ...base,
      async acquireSessionLease(_connId, holderId) {
        if (!currentHolder || currentHolder === holderId) {
          if (currentHolder !== holderId) epoch += 1;
          currentHolder = holderId;
          return { acquired: true, holder_id: currentHolder, lease_epoch: epoch };
        }
        return { acquired: false, holder_id: currentHolder, lease_epoch: epoch };
      },
      async releaseSessionLease(_connId, holderId) {
        if (currentHolder === holderId) {
          currentHolder = null;
          return true;
        }
        return false;
      },
    };
  }

  const socketsA = [];
  const socketsB = [];
  const runtimeA = new MultiSessionRuntime({
    config: {
      authDir: authDirA,
      connectionId: LEGACY_ID,
      multiSession: true,
      enabled: true,
      instanceId: "replica-a",
      conflictCooldownMs: 6_000,
    },
    supabase: makeLeaseSupabase(),
    resolveVersion: async () => [2, 3000, 1],
    makeSocket: () => {
      const s = createFakeSocket();
      socketsA.push(s);
      return s;
    },
  });
  const runtimeB = new MultiSessionRuntime({
    config: {
      authDir: authDirB,
      connectionId: LEGACY_ID,
      multiSession: true,
      enabled: true,
      instanceId: "replica-b",
      conflictCooldownMs: 6_000,
    },
    supabase: makeLeaseSupabase(),
    resolveVersion: async () => [2, 3000, 1],
    makeSocket: () => {
      const s = createFakeSocket();
      socketsB.push(s);
      return s;
    },
  });

  try {
    await runtimeA.init();
    assert.equal(await waitFor(() => socketsA.length === 1), true);
    assert.equal((await runtimeA.status(LEGACY_ID)).leaseEpoch, 1);

    // Replica B tenta iniciar ao mesmo tempo: bloqueada pelo lease de A!
    await runtimeB.init();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(socketsB.length, 0, "réplica secundária não deve abrir socket concorrente");
    assert.equal((await runtimeB.status(LEGACY_ID)).lifecycleState, "conflict_paused");
    assert.equal(runtimeB.metrics.leaseConflicts, 1);

    // Shutdown limpo de A libera o lease; B pode assumir com epoch=2
    await runtimeA.shutdown();
    assert.equal(currentHolder, null);
    await runtimeB.reconnect(LEGACY_ID);
    assert.equal(socketsB.length, 1);
    assert.equal((await runtimeB.status(LEGACY_ID)).leaseEpoch, 2);
  } finally {
    await runtimeA.shutdown();
    await runtimeB.shutdown();
    await removeRecoveryFiles(authDirA);
    await removeRecoveryFiles(authDirB);
  }
});

test("440 connectionReplaced pausa sessão em conflict_paused, 3x 500 badSession marca corrompida, backup atômico restaura creds.json truncado e watchdog recupera socket zumbi", async () => {
  const { runtime, authDir, sockets } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [LEGACY_ID]: MAIN_PHONE, [SECOND_ID]: SECOND_PHONE },
    connections: [],
  });

  try {
    const secondDir = `${authDir}/connections/${SECOND_ID}`;
    await writeCreds(secondDir, { registered: true });
    runtime.config.zombieGraceMs = 1_000;
    runtime.config.stableOpenWindowMs = 120;

    // 1. 440 connectionReplaced -> conflict_paused sem ping-pong imediato
    const session = runtime.getSession(SECOND_ID);
    await session.connect();
    assert.equal(sockets.length, 1);
    sockets[0].user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
    await sockets[0].emit("connection.update", { connection: "open" });
    assert.equal(session.status().lifecycleState, "connected");

    // Aguarda janela estável para zerar contadores de forma determinística
    await new Promise((r) => setTimeout(r, 150));

    await sockets[0].emit("connection.update", {
      connection: "close",
      lastDisconnect: { error: { output: { statusCode: 440 } } },
    });
    assert.equal(session.status().lifecycleState, "conflict_paused");
    assert.equal(session.status().conflictPaused, true);
    assert.equal(runtime.metrics.sessionConflicts, 1);
    session.clearReconnectTimer();

    // 2. Backup atômico de creds.json restaura arquivo truncado a 0 bytes
    await session.reconnect();
    assert.equal(sockets.length, 2);
    await sockets[1].emit("creds.update", {});
    await session.flushCredsSave();
    // Simula corrupção (OOM/queda de energia truncando creds.json para 0 bytes)
    await writeFile(`${secondDir}/creds.json`, "", "utf8");
    await session.reconnect();
    assert.equal(runtime.metrics.credsRestoredFromBackup, 1);
    assert.equal(session.registered, true, "creds.json deve ser auto-recuperado a partir de creds.json.bak");

    // 3. Watchdog detecta e recupera socket zumbi (ws.readyState === 3 CLOSED)
    const activeSocket = session.socket;
    activeSocket.ws = { readyState: 3, removeAllListeners() {} };
    let nowValue = 100_000;
    assert.equal(await runtime.checkSessionHealth({ now: () => nowValue }), 0, "primeira detecção apenas marca timestamp");
    nowValue += 1_500;
    assert.equal(await runtime.checkSessionHealth({ now: () => nowValue }), 1, "após graceMs, socket zumbi é reciclado");
    assert.equal(runtime.metrics.zombieSocketsRecovered, 1);
    session.clearReconnectTimer();

    // 4. 3x 500 badSession consecutivos marcam a sessão como corrompida e param o loop
    for (let i = 0; i < 3; i += 1) {
      session.clearReconnectTimer();
      await session.connect();
      const s = session.socket;
      await s.emit("connection.update", {
        connection: "close",
        lastDisconnect: { error: { output: { statusCode: 500 } } },
      });
    }
    assert.equal(session.status().corrupted, true);
    assert.equal(session.status().lifecycleState, "corrupted");
    assert.equal(await session.readMarker(SESSION_MARKERS.corrupted), true);
    assert.equal(session.reconnectTimer, null, "sessão corrompida não deve continuar agendando retries infinitos");
  } finally {
    await runtime.shutdown();
    await removeRecoveryFiles(authDir);
  }
});

test("encerra retry infinito de mídia histórica quando o reupload do WhatsApp retorna 404", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      throw Object.assign(new Error("media not found"), { status: 404 });
    },
  });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-HISTORY-404", fromMe: false },
    messageTimestamp: 1796122800,
    message: {
      imageMessage: {
        mimetype: "image/jpeg",
        fileLength: 128,
        fileName: "historico.jpg",
      },
    },
  };

  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(await waitFor(() => supabase.mediaStatuses.length === 1), true);
    assert.equal(supabase.mediaStatuses[0].status, "failed");
    assert.equal(runtime.journal.pending, 0, "404 histórico após reupload não deve prender o WAL");
    assert.equal(runtime.metrics.mediaDownloadFailed, 1);
    assert.equal(runtime.journal.healthy, true);
  } finally {
    await runtime.shutdown();
  }
});


test("mantém falha transitória de rede no WAL para nova tentativa de mídia", async () => {
  const { runtime, supabase } = await createRuntime({
    connectionId: LEGACY_ID,
    phones: { [SECOND_ID]: SECOND_PHONE },
    downloadMedia: async () => {
      throw Object.assign(new Error("temporary media gateway failure"), { status: 503 });
    },
  });
  const session = runtime.getSession(SECOND_ID);
  session.socket = createFakeSocket();
  session.socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
  const message = {
    key: { remoteJid: "5547991234567@s.whatsapp.net", id: "MEDIA-HISTORY-503", fromMe: false },
    messageTimestamp: 1796122800,
    message: {
      imageMessage: {
        mimetype: "image/jpeg",
        fileLength: 128,
        fileName: "temporario.jpg",
        mediaKey: Buffer.alloc(32),
      },
    },
  };

  try {
    await runtime.ingest(session, [message], "history");
    assert.equal(await waitFor(() => supabase.mediaStatuses.length > 0), true);
    assert.equal(supabase.mediaStatuses[0].status, "failed");
    assert.equal(runtime.journal.pending, 1, "503 deve permanecer recuperável no WAL");
    assert.equal(runtime.metrics.mediaDownloadFailed, 1);
  } finally {
    await runtime.shutdown();
  }
});

describe("readMessages (recibos de leitura, #130)", () => {
  function makeConnectedSocket(overrides = {}) {
    const socket = createFakeSocket();
    socket.user = { id: `${SECOND_PHONE}@s.whatsapp.net` };
    Object.assign(socket, overrides);
    return socket;
  }

  test("não envia nada quando a opção está off (default)", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = false;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    assert.deepEqual(result, { sent: 0, skipped: "disabled" });
    assert.equal(socket.readReceiptCalls.length, 0, "socket.readMessages não chamado");
  });

  test("envia as chaves válidas quando a opção está on", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m2" },
    ]);

    assert.deepEqual(result, { sent: 2, skipped: null });
    assert.equal(socket.readReceiptCalls.length, 1);
    assert.deepEqual(socket.readReceiptCalls[0], [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m2" },
    ]);
  });

  test("inclui participant para mensagens de grupo/broadcast", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: "120363xxx@g.us", id: "g1", participant: "5547990000000@s.whatsapp.net" },
    ]);

    assert.deepEqual(result, { sent: 1, skipped: null });
    assert.deepEqual(socket.readReceiptCalls[0], [
      { remoteJid: "120363xxx@g.us", id: "g1", participant: "5547990000000@s.whatsapp.net" },
    ]);
  });

  test("filtra chaves inválidas individualmente", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: "", id: "bad1" },
      { id: "bad2" },
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "ok1" },
    ]);

    assert.deepEqual(result, { sent: 1, skipped: null });
    assert.deepEqual(socket.readReceiptCalls[0], [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "ok1" },
    ]);
  });

  test("retorna invalid_keys quando nenhuma chave é válida", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: "", id: "" },
      null,
    ]);

    assert.deepEqual(result, { sent: 0, skipped: "invalid_keys" });
    assert.equal(socket.readReceiptCalls.length, 0);
  });

  test("captura falha async de socket.readMessages via try/catch (não é fire-and-forget)", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    // socket.readMessages rejeita de forma assíncrona: o await garante que o
    // erro chegue ao try/catch. Sem o await, o método reportaria sent:1 erroneamente.
    const socket = makeConnectedSocket({
      readReceiptImpl: () => {
        throw new Error("socket read failed");
      },
    });
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    assert.equal(result.skipped, "error");
    assert.equal(result.sent, 0);
    assert.match(result.reason, /socket read failed/);
    assert.equal(socket.readReceiptCalls.length, 1, "a chamada foi feita antes de falhar");
  });

  test("falha assíncrona rejeitada não propaga como erro (melhor esforço)", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket({
      readReceiptImpl: () => Promise.reject(new Error("async boom")),
    });
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    // Não atira; retorna erro controlado para não bloquear a fila.
    assert.equal(result.skipped, "error");
    assert.equal(result.sent, 0);
  });

  test("falha de leitura da configuração desativa o envio sem lançar", async () => {
    const { runtime } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    // getReadReceiptsEnabled quebra: readMessages deve tratar como off.
    const supabase = runtime.supabase;
    supabase.getReadReceiptsEnabled = () => {
      throw new Error("config read failed");
    };

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    assert.deepEqual(result, { sent: 0, skipped: "disabled" });
    assert.equal(socket.readReceiptCalls.length, 0);
  });

  test("retorna not_connected quando a sessão não tem socket conectado", async () => {
    const { runtime } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    runtime.getSession(SECOND_ID).socket = createFakeSocket(); // user = null

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    assert.equal(result.skipped, "not_connected");
    assert.equal(result.reason, "session_not_connected");
  });

  test("retorna not_supported quando o socket não tem readMessages", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    runtime.getSession(SECOND_ID).socket = { user: { id: `${SECOND_PHONE}@s.whatsapp.net` } };
    supabase.readReceiptsEnabled = true;

    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "m1" },
    ]);

    assert.deepEqual(result, { sent: 0, skipped: "not_supported" });
  });

  test("retorna empty para lista vazia sem tocar o socket", async () => {
    const { runtime } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;

    const result = await runtime.readMessages(SECOND_ID, []);
    assert.deepEqual(result, { sent: 0, skipped: "empty" });
    assert.equal(socket.readReceiptCalls.length, 0);
  });

  test("não retroativo: ativar a opção não envia recibos de chaves já lidas anteriormente", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = false;

    // Enquanto off, chamadas não enviam nada.
    await runtime.readMessages(SECOND_ID, [
      { remoteJid: `${SECOND_PHONE}@s.whatsapp.net`, id: "antigo" },
    ]);
    assert.equal(socket.readReceiptCalls.length, 0);

    // Ativar depois não resgata automaticamente o passado: só envia novas chaves.
    supabase.readReceiptsEnabled = true;
    const result = await runtime.readMessages(SECOND_ID, []);
    assert.deepEqual(result, { sent: 0, skipped: "empty" });
    assert.equal(socket.readReceiptCalls.length, 0, "ativação não dispara recebimento retroativo");
  });

  test("não envia recibos para mensagens de outra conexão (scope por sessão)", async () => {
    const { runtime, supabase } = await createRuntime({
      connectionId: SECOND_ID,
      phones: { [SECOND_ID]: SECOND_PHONE },
    });
    const socket = makeConnectedSocket();
    runtime.getSession(SECOND_ID).socket = socket;
    supabase.readReceiptsEnabled = true;

    // Chaves que pertencem a outro remoteJid são enviadas pelo socket da própria
    // conexão (o socket recebe exatamente as chaves validadas), sem routagem
    // para outra sessão.
    const result = await runtime.readMessages(SECOND_ID, [
      { remoteJid: "5599999999999@s.whatsapp.net", id: "outra" },
    ]);
    assert.deepEqual(result, { sent: 1, skipped: null });
    assert.deepEqual(socket.readReceiptCalls[0], [
      { remoteJid: "5599999999999@s.whatsapp.net", id: "outra" },
    ]);
  });
});
