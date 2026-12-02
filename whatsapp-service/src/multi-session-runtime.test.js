import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MultiSessionRuntime } from "./multi-session-runtime.js";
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
    end() {
      socket.ended = true;
    },
    emit(event, payload) {
      return handlers.get(event)?.(payload);
    },
  };
  return socket;
}

function createFakeSupabase({ connections = [], phones = {} } = {}) {
  const calls = [];
  return {
    calls,
    async listConnections() {
      return connections;
    },
    async getConfiguredPhone(connectionId) {
      return phones[connectionId] ?? null;
    },
    async ingest(connectionId) {
      calls.push({ op: "ingest", connectionId });
    },
    async setStatus(connectionId, status) {
      calls.push({ op: "status", connectionId, status });
    },
  };
}

async function createRuntime({ connections = [], phones = {}, config = {}, connectionId = null, multiSession = true } = {}) {
  const authDir = await mkdtemp(join(tmpdir(), "wa-runtime-"));
  const sockets = [];
  const supabase = createFakeSupabase({ connections, phones });
  const runtime = new MultiSessionRuntime({
    config: { authDir, connectionId, multiSession, enabled: true },
    supabase,
    logger: silentLogger,
    resolveVersion: async () => null,
    makeSocket: () => {
      const socket = createFakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  return { runtime, authDir, sockets, supabase };
}

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

async function writeCreds(authDir, { registered }) {
  await mkdir(authDir, { recursive: true });
  await writeFile(join(authDir, "creds.json"), JSON.stringify({ registered }), "utf8");
}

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
  const { runtime, sockets } = await createRuntime({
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
  assert.equal(sockets[0].pairingRequests.length, 1, "um único código é solicitado ao WhatsApp");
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
  await secondary.handleOpen(foreign);

  assert.equal(
    (await stat(join(authDir, "connections", SECOND_ID, SESSION_MARKERS.identityRejected))).isFile(),
    true,
    "rejeição persistida evita loop de reconexão com o mesmo par divergente",
  );
  const secondaryStatus = await runtime.status(SECOND_ID);
  assert.equal(secondaryStatus.identityRejected, true);

  const legacy = runtime.getSession(LEGACY_ID);
  await legacy.handleOpen({ user: { id: "5547911112223@s.whatsapp.net" }, end() {} });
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
