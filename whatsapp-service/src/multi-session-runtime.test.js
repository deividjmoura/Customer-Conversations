import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createMultiSessionRuntime } from "./multi-session-runtime.js";

const primaryId = "afa33516-72ea-46d9-8850-37eb3d1fa157";
const secondaryId = "d5ed6642-f801-48c8-bbd4-53c58a91b65b";
function expectOutboundPersisted(items, connectionId) {\n  assert.ok(items.some(item => item.connectionId === connectionId && item.event.direction === "outbound" && item.event.content === "Mensagem de teste"));\n}\n\nconst phones = new Map([
  [primaryId, "+5547996162721"],
  [secondaryId, "+5547996162722"],
]);

test("restores isolated sessions, pairs a second account and protects registered credentials", async () => {
  const authDirectories = [];
  const removedDirectories = [];
  const sockets = [];
  const sentMessages = [];
  const ingestedMessages = [];
  const statusUpdates = [];
  const supabase = {
    async listConnections() {
      return [
        { id: primaryId, phone_number: phones.get(primaryId), account_type: "business", connection_status: "connected" },
        { id: secondaryId, phone_number: phones.get(secondaryId), account_type: "personal", connection_status: "pending" },
      ];
    },
    async getConfiguredPhone(id) { return phones.get(id); },
    async setStatus(status, id) { statusUpdates.push({ status, id }); },
    async ingest(event, connectionId) { ingestedMessages.push({ event, connectionId }); return {}; },
  };

  const runtime = createMultiSessionRuntime({
    config: {
      connectionId: primaryId,
      authDir: "/app/data/whatsapp-auth",
      pairingToken: "a-test-token-with-more-than-32-characters",
    },
    supabase,
    port: 0,
    dependencies: {
      async mkdir(path) { authDirectories.push(path); },
      async rm(path) { removedDirectories.push(path); },
      async useMultiFileAuthState(path) {
        return {
          state: { creds: { registered: path === "/app/data/whatsapp-auth" } },
          saveCreds: async () => {},
        };
      },
      async fetchLatestBaileysVersion() { return { version: [2, 3000, 0] }; },
      Browsers: { ubuntu: () => ["Ubuntu", "Chrome", "1.0"] },
      DisconnectReason: { loggedOut: 401 },
      makeWASocket(options) {
        const ev = new EventEmitter();
        const registered = options.auth.creds.registered;
        const socket = {
          ev,
          user: registered ? { id: "5547996162721@s.whatsapp.net" } : null,
          requestPairingCode: async () => "1234-5678",
          async sendMessage(jid, payload) {
            sentMessages.push({ jid, payload });
            const sent = {
              key: { id: "outbound-message-1", fromMe: true, remoteJid: jid },
              message: { conversation: payload.text },
              messageTimestamp: Math.floor(Date.now() / 1000),
            };
            ev.emit("messages.upsert", {
              messages: [sent],
              type: "append",
              requestId: "send-request",
            });
            return sent;
          },
          end() {},
        };
        sockets.push(socket);
        setTimeout(() => {
          ev.emit("connection.update", { connection: "connecting" });
          if (registered) ev.emit("connection.update", { connection: "open" });
        }, 0);
        return socket;
      },
    },
  });

  try {
    const port = await runtime.start();
    assert.ok(port > 0);
    assert.deepEqual(
      authDirectories.sort(),
      [
        "/app/data/whatsapp-auth",
        `/app/data/whatsapp-auth.connections/${secondaryId}`,
      ].sort(),
    );
    assert.equal(sockets.length, 2);

    await new Promise(resolve => setTimeout(resolve, 30));
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    const healthBody = await health.json();
    assert.equal(healthBody.connectionCount, 2);
    assert.equal(healthBody.connectedCount, 1);
    assert.equal(JSON.stringify(healthBody).includes("5547996162721"), false);

    const unauthorized = await fetch(`http://127.0.0.1:${port}/pairing`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ connectionId: secondaryId, phone: "5547996162722" }),
    });
    assert.equal(unauthorized.status, 401);

    await new Promise(resolve => setTimeout(resolve, 10));
    const pairing = await fetch(`http://127.0.0.1:${port}/pairing`, {
      method: "POST",
      headers: {
        authorization: "Bearer a-test-token-with-more-than-32-characters",
        "content-type": "application/json",
      },
      body: JSON.stringify({ connectionId: secondaryId, phone: "5547996162722" }),
    });
    assert.equal(pairing.status, 200);
    assert.equal((await pairing.json()).code, "1234-5678");

    sockets[1].user = { id: "5547996162722@s.whatsapp.net" };
    sockets[1].ev.emit("connection.update", { connection: "open" });
    await new Promise(resolve => setTimeout(resolve, 10));

    const send = await fetch(`http://127.0.0.1:${port}/send`, {
      method: "POST",
      headers: {
        authorization: "Bearer a-test-token-with-more-than-32-characters",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        connectionId: secondaryId,
        phone: "5547996162721",
        text: "Mensagem de teste",
      }),
    });
    assert.equal(send.status, 200);
    assert.equal((await send.json()).messageId, "outbound-message-1");
    assert.deepEqual(sentMessages, [{
      jid: "5547996162721@s.whatsapp.net",
      payload: { text: "Mensagem de teste" },
    }]);
    await new Promise(resolve => setTimeout(resolve, 10));
    expectOutboundPersisted(ingestedMessages, secondaryId);

    const reset = await fetch(`http://127.0.0.1:${port}/reset`, {
      method: "POST",
      headers: {
        authorization: "Bearer a-test-token-with-more-than-32-characters",
        "content-type": "application/json",
      },
      body: JSON.stringify({ connectionId: primaryId }),
    });
    assert.equal(reset.status, 409);
    assert.deepEqual(removedDirectories, []);
  } finally {
    await runtime.close();
  }
});
