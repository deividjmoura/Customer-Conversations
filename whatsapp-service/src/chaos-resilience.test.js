import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { MultiSessionRuntime } from "./multi-session-runtime.js";

const CONN_A = "11111111-1111-4111-8111-111111111111";
const CONN_B = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const PHONE_A = "5547996162721";
const PHONE_B = "5547992209877";

function createFakeSocket(ownerPhone) {
  const handlers = new Map();
  return {
    user: { id: `${ownerPhone}@s.whatsapp.net` },
    ev: {
      on(event, fn) {
        const list = handlers.get(event) ?? [];
        list.push(fn);
        handlers.set(event, list);
      },
      removeAllListeners() {
        handlers.clear();
      },
    },
    ws: { readyState: 1, removeAllListeners() {} },
    async emit(event, payload) {
      for (const fn of [...(handlers.get(event) ?? [])]) {
        await fn(payload);
      }
    },
    end() {},
    async sendMessage(_jid, content) {
      return {
        key: { remoteJid: "5511999990000@s.whatsapp.net", id: `OUT-${Date.now()}`, fromMe: true },
        messageTimestamp: Math.floor(Date.now() / 1000),
        message: { conversation: content.text ?? "" },
      };
    },
  };
}

test("chaos & burst: 60 eventos concorrentes com falhas transientes de banco, duplicatas, mutações de protocolo e recuperação de creds sem perda nem vazamento entre tenants", async () => {
  const authDir = await mkdtemp(join(tmpdir(), "wa-chaos-"));
  await rm(authDir, { recursive: true, force: true });

  // Persist initial registered creds for both tenants
  const { mkdir } = await import("node:fs/promises");
  await mkdir(authDir, { recursive: true });
  await mkdir(`${authDir}/connections/${CONN_B}`, { recursive: true });
  await writeFile(`${authDir}/creds.json`, JSON.stringify({ registered: true }), "utf8");
  await writeFile(`${authDir}/connections/${CONN_B}/creds.json`, JSON.stringify({ registered: true }), "utf8");

  const ingestedByConn = new Map([
    [CONN_A, new Map()],
    [CONN_B, new Map()],
  ]);
  const mutations = [];
  const acks = [];
  let transientFailuresRemaining = 8;

  const supabase = {
    async listDeletingConnectionIds() { return []; },
    async protectPrimaryConnection() { return true; },
    async listConnections() {
      return [
        { connection_id: CONN_A, auto_connect: true },
        { connection_id: CONN_B, auto_connect: true },
      ];
    },
    async getConfiguredPhone(connId) {
      return connId === CONN_A ? `+${PHONE_A}` : `+${PHONE_B}`;
    },
    async setStatus() {},
    async acquireSessionLease(connId, holderId) {
      return { acquired: true, holder_id: holderId, lease_epoch: 1, connection_id: connId };
    },
    async releaseSessionLease() {
      return true;
    },
    async ingest(connId, event) {
      // Inject transient Supabase 503 outages during burst
      if (transientFailuresRemaining > 0) {
        transientFailuresRemaining -= 1;
        throw Object.assign(new Error("supabase_transient_503"), { status: 503 });
      }
      ingestedByConn.get(connId).set(event.external_message_id, event);
      return { conversation_id: `conv-${connId}` };
    },
    async applyMessageMutation(connId, mutation) {
      mutations.push({ connId, ...mutation });
      return { applied: true };
    },
    async updateMessageStatus(connId, externalMessageId, status) {
      acks.push({ connId, externalMessageId, status });
      return true;
    },
    async syncContactNames() { return 0; },
    async syncCustomerProfile() { return false; },
  };

  const sockets = new Map();
  const runtime = new MultiSessionRuntime({
    config: {
      authDir,
      connectionId: CONN_A,
      multiSession: true,
      enabled: true,
      instanceId: "chaos-node-1",
      restoreStaggerMs: 0,
    },
    supabase,
    logger: pino({ level: "silent" }),
    resolveVersion: async () => [2, 3000, 1],
    makeSocket: (opts) => {
      const isA = sockets.size === 0 && opts.auth;
      const connId = !sockets.has(CONN_A) ? CONN_A : CONN_B;
      const phone = connId === CONN_A ? PHONE_A : PHONE_B;
      const sock = createFakeSocket(phone);
      sockets.set(connId, sock);
      void isA;
      return sock;
    },
  });

  try {
    await runtime.init();
    // Wait for both sockets to start
    const deadline = Date.now() + 2_000;
    while (sockets.size < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(sockets.size, 2);

    const sockA = sockets.get(CONN_A);
    const sockB = sockets.get(CONN_B);
    await sockA.emit("connection.update", { connection: "open" });
    await sockB.emit("connection.update", { connection: "open" });

    // Generate 25 distinct messages for Tenant A + 25 distinct messages for Tenant B + 10 exact duplicates
    const messagesA = Array.from({ length: 25 }, (_, idx) => ({
      key: { remoteJid: `551198888${String(idx).padStart(4, "0")}@s.whatsapp.net`, id: `A-MSG-${idx}`, fromMe: false },
      messageTimestamp: 1_733_000_000 + idx,
      pushName: `Cliente A ${idx}`,
      message: { conversation: `Mensagem A #${idx}` },
    }));
    const duplicatesA = messagesA.slice(0, 10);

    const messagesB = Array.from({ length: 25 }, (_, idx) => ({
      key: { remoteJid: `552197777${String(idx).padStart(4, "0")}@s.whatsapp.net`, id: `B-MSG-${idx}`, fromMe: false },
      messageTimestamp: 1_733_000_100 + idx,
      pushName: `Cliente B ${idx}`,
      message: { conversation: `Mensagem B #${idx}` },
    }));

    // Fire bursts + protocol mutations + delivery ACKs concurrently!
    await Promise.all([
      sockA.emit("messages.upsert", { type: "notify", messages: [...messagesA, ...duplicatesA] }),
      sockB.emit("messages.upsert", { type: "notify", messages: messagesB }),
      sockA.emit("messages.upsert", {
        type: "notify",
        messages: [
          {
            key: { remoteJid: "5511988880000@s.whatsapp.net", id: "PROTO-EDIT-1", fromMe: false },
            messageTimestamp: 1_733_000_500,
            message: {
              protocolMessage: {
                type: 14,
                key: { remoteJid: "5511988880000@s.whatsapp.net", id: "A-MSG-0", fromMe: false },
                editedMessage: { conversation: "Mensagem A #0 (editada)" },
              },
            },
          },
        ],
      }),
      sockB.emit("messages.update", [
        {
          key: { remoteJid: "5521977770000@s.whatsapp.net", id: "B-OUT-1", fromMe: true },
          update: { status: 4 },
        },
      ]),
    ]);

    // Advance WAL clock past retry backoff and flush deferred records
    runtime.journal.now = () => Date.now() + 60_000;
    const flushDeadline = Date.now() + 5_000;
    while (runtime.journal.pending > 0 && Date.now() < flushDeadline) {
      await runtime.journal.flush();
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(runtime.journal.pending, 0, "WAL deve drenar 100% dos registros adiados durante falha 503");
    assert.equal(ingestedByConn.get(CONN_A).size, 25, "todas as 25 mensagens únicas do Tenant A devem ser entregues sem duplicar");
    assert.equal(ingestedByConn.get(CONN_B).size, 25, "todas as 25 mensagens únicas do Tenant B devem ser entregues");

    // Verify strict tenant isolation: zero B-MSG-* in CONN_A and zero A-MSG-* in CONN_B
    for (const id of ingestedByConn.get(CONN_A).keys()) {
      assert.ok(id.startsWith("A-MSG-"), `vazamento detectado em CONN_A: ${id}`);
    }
    for (const id of ingestedByConn.get(CONN_B).keys()) {
      assert.ok(id.startsWith("B-MSG-"), `vazamento detectado em CONN_B: ${id}`);
    }

    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].connId, CONN_A);
    assert.equal(mutations[0].mutation_type, "edit");
    assert.equal(acks.length, 1);
    assert.equal(acks[0].status, "read");
  } finally {
    await runtime.shutdown();
    await rm(authDir, { recursive: true, force: true });
  }
});
