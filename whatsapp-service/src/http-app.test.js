// Testes de integração da camada HTTP real do serviço Baileys.
// O servidor criado aqui é o MESMO objeto usado em produção
// (createWhatsAppServer), com o runtime substituído por um duplo
// determinístico que segue o contrato de MultiSessionRuntime. Isso prova a
// fronteira consumida pelo Next.js (rotas, bearer token, corpo, resposta e
// mapeamento de erros) sem abrir socket real do WhatsApp.
import test from "node:test";
import assert from "node:assert/strict";
import { createWhatsAppServer } from "./http-app.js";
import { PairingError } from "./multi-session-helpers.js";

const LEGACY_ID = "11111111-1111-4111-8111-111111111111";
const SECOND_ID = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const THIRD_ID = "304411d7-45e3-49e4-8af5-a90cd0e3f743";
const TOKEN = "secret-pairing-token";
const AUTH = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

function createFakeRuntime() {
  const calls = { pairing: [], send: [], sendMedia: [], status: [], readMessages: [], organizationPurges: [], journalRequeues: [] };
  let pairingBehavior = async (connectionId, phone) => ({
    code: `CODE-${phone.slice(-4)}`,
    expiresInSeconds: 60,
    connectionId,
    reused: false,
  });
  const inFlight = new Map();
  const runtime = {
    calls,
    sessions: new Map(),
    setPairingBehavior(behavior) {
      pairingBehavior = behavior;
    },
    requestPairing(connectionId, phone, options) {
      calls.pairing.push(options ? { connectionId, phone, options } : { connectionId, phone });
      // Espelha o contrato real: dedup de solicitações simultâneas do
      // mesmo telefone pela sessão (pairingInFlight), cooldown/reuso e
      // mapeamento de erros ficam no runtime — a camada HTTP só transporta.
      const key = `${connectionId}:${phone}`;
      if (!inFlight.has(key)) {
        inFlight.set(
          key,
          Promise.resolve(pairingBehavior(connectionId, phone)).finally(() => {
            inFlight.delete(key);
          }),
        );
      }
      return inFlight.get(key);
    },
    async status(connectionId) {
      calls.status.push(connectionId);
      return { connectionId, status: "pending" };
    },
    async reconnect(connectionId) {
      return { connectionId, queued: true };
    },
    async disconnect(connectionId) {
      return { connectionId, disconnected: true };
    },
    async reset(connectionId, confirm) {
      return { connectionId, reset: confirm === true };
    },
    async deleteUnpairedRegistration(connectionId, expectedPhone) {
      return { connectionId, phone: expectedPhone, deleted: true };
    },
    async send(connectionId, phone, text, options) {
      calls.send.push(options ? { connectionId, phone, text, options } : { connectionId, phone, text });
      return { messageId: `MSG-${calls.send.length}` };
    },
    async sendMedia(connectionId, phone, payload) {
      calls.sendMedia.push({ connectionId, phone, payload });
      return { messageId: `MEDIA-${calls.sendMedia.length}`, mediaStored: true };
    },
    async readMessages(connectionId, messages) {
      calls.readMessages.push({ connectionId, messages });
      return { sent: messages.length, skipped: null };
    },
    async purgeOrganizationConnections(organizationId, connections) {
      calls.organizationPurges.push({ organizationId, connections });
      return { ok: true, complete: true, organizationId, purgedConnections: connections.length };
    },
    async requeueQuarantinedJournal(options) {
      calls.journalRequeues.push(options);
      return 3;
    },
    async listStatus() {
      return [];
    },
    health() {
      return { sessions: 0, restoreSkipped: 0 };
    },
  };
  return runtime;
}

function startServer(runtime, { enabled = true, connectionId = LEGACY_ID } = {}) {
  const server = createWhatsAppServer({
    config: {
      enabled,
      pairingToken: TOKEN,
      connectionId,
      multiSession: true,
      managedConnectionIds: [],
    },
    runtime,
    logger: { warn() {}, info() {}, error() {}, child() {
      return this;
    } },
  });
  server.listen(0, "127.0.0.1");
  return new Promise((resolve) => server.once("listening", () => resolve(server)));
}

async function call(server, path, { method = "POST", headers = AUTH, body } = {}) {
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  return { status: response.status, payload };
}

test("health é público e não exige token", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status, payload } = await call(server, "/health", { method: "GET", headers: {} });
    assert.equal(status, 200);
    assert.deepEqual(payload, { sessions: 0, restoreSkipped: 0 });
  } finally {
    server.close();
  }
});

test("rotas autenticadas rejeitam token ausente ou errado com 401", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const withoutToken = await call(server, "/connections", { method: "GET", headers: {} });
    assert.equal(withoutToken.status, 401);
    assert.equal(withoutToken.payload.code, "unauthorized");

    const wrongToken = await call(server, "/connections", {
      method: "GET",
      headers: { authorization: "Bearer wrong-token" },
    });
    assert.equal(wrongToken.status, 401);

    const withToken = await call(server, "/connections", { method: "GET" });
    assert.equal(withToken.status, 200);
    assert.equal(withToken.payload.configuredConnectionId, LEGACY_ID);
  } finally {
    server.close();
  }
});

test("pareamento de um número novo devolve o código no contrato consumido pelo painel", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status, payload } = await call(server, `/connections/${SECOND_ID}/pairing`, {
      body: { phone: "5547992209877" },
    });
    assert.equal(status, 200);
    assert.equal(payload.code, "CODE-9877");
    assert.equal(payload.expiresInSeconds, 60);
    assert.equal(payload.reused, false);
    assert.deepEqual(runtime.calls.pairing, [{ connectionId: SECOND_ID, phone: "5547992209877" }]);
  } finally {
    server.close();
  }
});

test("telefone inválido é rejeitado antes de alcançar o runtime", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    for (const phone of ["", "123", "abc", null, undefined]) {
      const { status, payload } = await call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone } });
      assert.equal(status, 400, `telefone ${String(phone)} deveria virar 400`);
      assert.equal(payload.code, "invalid_phone");
    }
    assert.equal(runtime.calls.pairing.length, 0, "runtime não deve ser acionado");
  } finally {
    server.close();
  }
});

test("corpo malformado vira 400 sem quebrar o servidor", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/connections/${SECOND_ID}/pairing`, {
      method: "POST",
      headers: AUTH,
      body: "{not-json",
    });
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.equal(payload.code, "invalid_body");

    const healthy = await call(server, "/health", { method: "GET", headers: {} });
    assert.equal(healthy.status, 200);
  } finally {
    server.close();
  }
});

test("erros específicos do runtime chegam à interface com código e mensagem", async () => {
  const runtime = createFakeRuntime();
  runtime.setPairingBehavior(() => {
    throw new PairingError(
      "session_already_registered",
      "Este número já possui uma sessão WhatsApp registrada.",
      409,
    );
  });
  const server = await startServer(runtime);
  try {
    const { status, payload } = await call(server, `/connections/${SECOND_ID}/pairing`, {
      body: { phone: "5547992209877" },
    });
    assert.equal(status, 409);
    assert.equal(payload.code, "session_already_registered");
    assert.match(payload.error, /já possui uma sessão/);
  } finally {
    server.close();
  }
});

test("erro inesperado vira 500 genérico sem vazar stack ou detalhes internos", async () => {
  const runtime = createFakeRuntime();
  runtime.setPairingBehavior(() => {
    throw new TypeError("Cannot read properties of undefined (reading 'jid')");
  });
  const server = await startServer(runtime);
  try {
    const { status, payload } = await call(server, `/connections/${SECOND_ID}/pairing`, {
      body: { phone: "5547992209877" },
    });
    assert.equal(status, 500);
    assert.equal(payload.code, "pairing_failed");
    assert.equal(JSON.stringify(payload).includes("jid"), false, "não pode vazar detalhe interno");
  } finally {
    server.close();
  }
});

test("números diferentes pareiam de forma independente na mesma instância", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const first = await call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } });
    const second = await call(server, `/connections/${THIRD_ID}/pairing`, { body: { phone: "5547993333333" } });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.notEqual(first.payload.code, second.payload.code);
    assert.equal(first.payload.connectionId, SECOND_ID);
    assert.equal(second.payload.connectionId, THIRD_ID);
  } finally {
    server.close();
  }
});

test("solicitações simultâneas para o mesmo número compartilham a mesma geração de código", async () => {
  const runtime = createFakeRuntime();
  let generations = 0;
  runtime.setPairingBehavior(async () => {
    generations += 1;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { code: "SHARED-1", expiresInSeconds: 60, reused: false };
  });
  const server = await startServer(runtime);
  try {
    const [a, b] = await Promise.all([
      call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } }),
      call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.payload.code, "SHARED-1");
    assert.equal(b.payload.code, "SHARED-1");
    assert.equal(generations, 1, "o código deve ser gerado uma única vez");
  } finally {
    server.close();
  }
});

test("nova tentativa após falha não fica presa a estado da tentativa anterior", async () => {
  const runtime = createFakeRuntime();
  let attempt = 0;
  runtime.setPairingBehavior(() => {
    attempt += 1;
    if (attempt === 1) {
      throw new PairingError("socket_not_ready", "O serviço ainda está conectando.", 503);
    }
    return { code: "RETRY-OK", expiresInSeconds: 60, reused: false };
  });
  const server = await startServer(runtime);
  try {
    const failed = await call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } });
    assert.equal(failed.status, 503);
    assert.equal(failed.payload.code, "socket_not_ready");

    const retried = await call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } });
    assert.equal(retried.status, 200);
    assert.equal(retried.payload.code, "RETRY-OK");
  } finally {
    server.close();
  }
});

test("método ou ação incorretos respondem 405/404 sem tocar o runtime", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const wrongMethod = await call(server, `/connections/${SECOND_ID}/pairing`, { method: "GET" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.payload.code, "method_not_allowed");

    const unknownAction = await call(server, `/connections/${SECOND_ID}/remover`, {});
    assert.equal(unknownAction.status, 404);

    const malformedId = await call(server, "/connections/nao-e-uuid/pairing", { body: { phone: "5547992209877" } });
    assert.equal(malformedId.status, 404);

    const noAction = await call(server, `/connections/${SECOND_ID}`, { method: "GET" });
    assert.equal(noAction.status, 404);

    assert.equal(runtime.calls.pairing.length, 0);
  } finally {
    server.close();
  }
});

test("rotas legadas de conexão única usam WHATSAPP_CONNECTION_ID", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const pairing = await call(server, "/pairing", { body: { phone: "5547996162721" } });
    assert.equal(pairing.status, 200);
    assert.deepEqual(runtime.calls.pairing, [{ connectionId: LEGACY_ID, phone: "5547996162721" }]);

    const status = await call(server, "/status", { method: "GET" });
    assert.equal(status.status, 200);
    assert.deepEqual(runtime.calls.status, [LEGACY_ID]);
  } finally {
    server.close();
  }
});

test("envio por rota com escopo e por rota legada chegam ao runtime com a conexão correta", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const scoped = await call(server, `/connections/${SECOND_ID}/send`, {
      body: { phone: "5547991234567", text: "Olá!" },
    });
    assert.equal(scoped.status, 200);
    assert.equal(scoped.payload.accepted, true);
    assert.equal(scoped.payload.messageId, "MSG-1");

    const legacy = await call(server, "/send", {
      body: { connectionId: LEGACY_ID, phone: "5547991234567", text: "Olá de novo!" },
    });
    assert.equal(legacy.status, 200);
    assert.equal(legacy.payload.messageId, "MSG-2");
    assert.deepEqual(runtime.calls.send, [
      { connectionId: SECOND_ID, phone: "5547991234567", text: "Olá!" },
      { connectionId: LEGACY_ID, phone: "5547991234567", text: "Olá de novo!" },
    ]);
  } finally {
    server.close();
  }
});

test("serviço desabilitado responde 503 connect_disabled em ações, mas health segue ativo", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime, { enabled: false, connectionId: undefined });
  try {
    const pairing = await call(server, `/connections/${SECOND_ID}/pairing`, { body: { phone: "5547992209877" } });
    assert.equal(pairing.status, 503);
    assert.equal(pairing.payload.code, "connect_disabled");

    const legacyPairing = await call(server, "/pairing", { body: { phone: "5547996162721" } });
    assert.equal(legacyPairing.status, 503);

    const health = await call(server, "/health", { method: "GET", headers: {} });
    assert.equal(health.status, 200);
    assert.equal(runtime.calls.pairing.length, 0);
  } finally {
    server.close();
  }
});

test("rota legada sem WHATSAPP_CONNECTION_ID configurado responde 400 claro", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime, { connectionId: null });
  try {
    const legacy = await call(server, "/pairing", { body: { phone: "5547996162721" } });
    assert.equal(legacy.status, 400);
    assert.equal(legacy.payload.code, "legacy_connection_missing");
  } finally {
    server.close();
  }
});

test("repassa forceReset no pareamento para destravar repareamento direto", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status, payload } = await call(server, `/connections/${SECOND_ID}/pairing`, {
      body: { phone: "5547992209877", forceReset: true },
    });
    assert.equal(status, 200);
    assert.equal(payload.code, "CODE-9877");
    assert.deepEqual(runtime.calls.pairing, [
      { connectionId: SECOND_ID, phone: "5547992209877", options: { forceReset: true } },
    ]);
  } finally {
    server.close();
  }
});

test("aceita envio de mensagens longas até 4096 caracteres com acentos e quebras de linha", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const longMessage = `${"Atenção cliente: linha de orientação.\n".repeat(100)}Fim.`;
    assert.ok(longMessage.length > 3800 && longMessage.length <= 4096);
    const { status, payload } = await call(server, "/send", {
      body: { connectionId: SECOND_ID, phone: "5547991234567", text: longMessage },
    });
    assert.equal(status, 200);
    assert.equal(payload.accepted, true);
    assert.equal(runtime.calls.send[0]?.text, longMessage);
  } finally {
    server.close();
  }
});

test("roteia /connections/:id/send-media e repassa metadados de encaminhamento em /send e /send-media", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const mediaRes = await call(server, `/connections/${SECOND_ID}/send-media`, {
      body: {
        phone: "5547991234567",
        base64: Buffer.from("%PDF-1.7\nconteudo").toString("base64"),
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        caption: "Segue proposta",
        requestId: "33333333-3333-4333-8333-333333333333",
        isForwarded: true,
        forwardedFromMessageId: "44444444-4444-4444-8444-444444444444",
      },
    });
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.payload.accepted, true);
    assert.equal(mediaRes.payload.mediaStored, true);
    assert.equal(runtime.calls.sendMedia.length, 1);
    assert.equal(runtime.calls.sendMedia[0].connectionId, SECOND_ID);
    assert.equal(runtime.calls.sendMedia[0].payload.isForwarded, true);
    assert.equal(
      runtime.calls.sendMedia[0].payload.forwardedFromMessageId,
      "44444444-4444-4444-8444-444444444444",
    );

    const textFwd = await call(server, `/connections/${SECOND_ID}/send`, {
      body: {
        phone: "5547991234567",
        text: "Encaminhando aviso",
        requestId: "55555555-5555-4555-8555-555555555555",
        isForwarded: true,
        forwardedFromMessageId: "66666666-6666-4666-8666-666666666666",
      },
    });
    assert.equal(textFwd.status, 200);
    assert.deepEqual(runtime.calls.send[0], {
      connectionId: SECOND_ID,
      phone: "5547991234567",
      text: "Encaminhando aviso",
      options: {
        requestId: "55555555-5555-4555-8555-555555555555",
        isForwarded: true,
        forwardedFromMessageId: "66666666-6666-4666-8666-666666666666",
      },
    });
  } finally {
    server.close();
  }
});


test("purge: exige token, confirmação explícita e telefone; repassa relatório de falha parcial", async () => {
  const runtime = createFakeRuntime();
  const purgeCalls = [];
  runtime.purgeConnection = async (connectionId, expectedPhone) => {
    purgeCalls.push({ connectionId, expectedPhone });
    if (expectedPhone === "+5547000000000") {
      const error = new PairingError("purge_storage_failed", "Falha no Storage.", 502);
      error.details = { complete: false, retryable: true, failedLayer: "storage", layers: { storage: { status: "failed" } } };
      throw error;
    }
    return { ok: true, complete: true, connectionId, layers: {} };
  };
  const server = await startServer(runtime);
  try {
    const path = `/connections/${SECOND_ID}/purge`;
    assert.equal((await call(server, path, { headers: {}, body: { expectedPhone: "+5547992209877", confirm: true } })).status, 401);

    const noConfirm = await call(server, path, { body: { expectedPhone: "+5547992209877" } });
    assert.equal(noConfirm.status, 400);
    assert.equal(noConfirm.payload.code, "purge_confirmation_required");

    const noPhone = await call(server, path, { body: { confirm: true } });
    assert.equal(noPhone.status, 400);
    assert.equal(purgeCalls.length, 0, "nada chega ao runtime sem dupla confirmação");

    const wrongMethod = await call(server, path, { method: "DELETE", body: { expectedPhone: "+5547992209877", confirm: true } });
    assert.equal(wrongMethod.status, 405);

    const ok = await call(server, path, { body: { expectedPhone: "+5547992209877", confirm: true } });
    assert.equal(ok.status, 200);
    assert.equal(ok.payload.complete, true);
    assert.deepEqual(purgeCalls[0], { connectionId: SECOND_ID, expectedPhone: "+5547992209877" });

    const partial = await call(server, path, { body: { expectedPhone: "+5547000000000", confirm: true } });
    assert.equal(partial.status, 502);
    assert.equal(partial.payload.code, "purge_storage_failed");
    assert.equal(partial.payload.complete, false);
    assert.equal(partial.payload.failedLayer, "storage");
    assert.equal(partial.payload.retryable, true);
  } finally {
    server.close();
  }
});


test("exclusão integral de organização exige bearer e confirmação e encaminha a lista", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const organizationId = "405522e8-56f4-4af5-9bf6-a90cd0e3f754";
    const connections = [{ id: SECOND_ID, phone_number: "+5547992209877" }];
    const readiness = await call(server, `/organizations/${organizationId}/purge`, { method: "GET" });
    assert.equal(readiness.status, 200);
    assert.equal(readiness.payload.organizationPurge, true);
    assert.equal(readiness.payload.available, true);

    const unauthorized = await call(server, `/organizations/${organizationId}/purge`, {
      headers: { "content-type": "application/json" },
      body: { confirm: true, connections },
    });
    assert.equal(unauthorized.status, 401);

    const missingConfirmation = await call(server, `/organizations/${organizationId}/purge`, {
      body: { connections },
    });
    assert.equal(missingConfirmation.status, 400);
    assert.equal(missingConfirmation.payload.code, "organization_purge_confirmation_required");

    const accepted = await call(server, `/organizations/${organizationId}/purge`, {
      body: { confirm: true, connections },
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.payload.complete, true);
    assert.deepEqual(runtime.calls.organizationPurges, [{ organizationId, connections }]);
  } finally {
    server.close();
  }
});

test("exclusão integral recusa identificador de organização inválido", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const result = await call(server, "/organizations/not-a-uuid/purge", {
      body: { confirm: true, connections: [] },
    });
    assert.equal(result.status, 400);
    assert.equal(result.payload.code, "invalid_organization_id");
  } finally {
    server.close();
  }
});

test("/ready reflete prontidão (200 vs 503), /diagnostics exige token e x-request-id é propagado com segurança", async () => {
  const runtime = createFakeRuntime();
  let isReady = true;
  runtime.ready = () => (isReady ? { ready: true } : { ready: false, reason: "stopping" });
  runtime.diagnostics = () => ({ instanceId: "replica-1", ready: isReady, sessions: [] });

  const server = await startServer(runtime);
  try {
    const { port } = server.address();
    const readyOk = await fetch(`http://127.0.0.1:${port}/ready`, {
      headers: { "x-request-id": "req-valid-12345" },
    });
    assert.equal(readyOk.status, 200);
    assert.equal(readyOk.headers.get("x-request-id"), "req-valid-12345");
    assert.deepEqual(await readyOk.json(), { ready: true });

    isReady = false;
    const readyDraining = await fetch(`http://127.0.0.1:${port}/ready`, {
      headers: { "x-request-id": "unsafe header <script>alert(1)</script>" },
    });
    assert.equal(readyDraining.status, 503);
    assert.notEqual(readyDraining.headers.get("x-request-id"), "unsafe header <script>alert(1)</script>");
    assert.ok((readyDraining.headers.get("x-request-id") ?? "").length >= 8);

    const diagUnauth = await call(server, "/diagnostics", { method: "GET", headers: {} });
    assert.equal(diagUnauth.status, 401);

    const diagAuth = await call(server, "/diagnostics", { method: "GET" });
    assert.equal(diagAuth.status, 200);
    assert.equal(diagAuth.payload.instanceId, "replica-1");
  } finally {
    server.close();
  }
});

test("roteia POST /connections/:id/read-messages e repassa chaves ao runtime", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status, payload: body } = await call(server, `/connections/${SECOND_ID}/read-messages`, {
      body: {
        messages: [
          { remoteJid: "5511999999999@s.whatsapp.net", id: "m1" },
          { remoteJid: "5511888888888@s.whatsapp.net", id: "m2", participant: "5511777777777@s.whatsapp.net" },
        ],
      },
    });
    assert.equal(status, 200);
    assert.equal(body.accepted, true);
    assert.equal(body.sent, 2);
    assert.equal(runtime.calls.readMessages.length, 1);
    assert.equal(runtime.calls.readMessages[0].connectionId, SECOND_ID);
    assert.equal(runtime.calls.readMessages[0].messages.length, 2);
  } finally {
    server.close();
  }
});

test("/connections/:id/read-messages aceita corpo vazio sem chamar o runtime", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status, payload: body } = await call(server, `/connections/${SECOND_ID}/read-messages`, { body: {} });
    assert.equal(status, 200);
    assert.equal(body.skipped, "empty");
    assert.equal(runtime.calls.readMessages.length, 0);
  } finally {
    server.close();
  }
});

test("/connections/:id/read-messages rejeita método incorreto", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const { status } = await call(server, `/connections/${SECOND_ID}/read-messages`, { method: "GET" });
    assert.equal(status, 405);
  } finally {
    server.close();
  }
});


test("POST /journal/requeue exige bearer, conexão válida e repassa filtro de motivo", async () => {
  const runtime = createFakeRuntime();
  const server = await startServer(runtime);
  try {
    const unauthorized = await call(server, "/journal/requeue", {
      headers: { "content-type": "application/json" },
      body: { connectionId: SECOND_ID, reason: "retry_exhausted" },
    });
    assert.equal(unauthorized.status, 401);

    const invalidId = await call(server, "/journal/requeue", {
      body: { connectionId: "not-a-uuid", reason: "retry_exhausted" },
    });
    assert.equal(invalidId.status, 400);
    assert.equal(invalidId.payload.code, "invalid_connection_id");

    const invalidReason = await call(server, "/journal/requeue", {
      body: { connectionId: SECOND_ID, reason: "retry exhausted; select *" },
    });
    assert.equal(invalidReason.status, 400);
    assert.equal(invalidReason.payload.code, "invalid_quarantine_reason");

    const invalidLimit = await call(server, "/journal/requeue", {
      body: { connectionId: SECOND_ID, reason: "retry_exhausted", limit: 101 },
    });
    assert.equal(invalidLimit.status, 400);
    assert.equal(invalidLimit.payload.code, "invalid_requeue_limit");

    const accepted = await call(server, "/journal/requeue", {
      body: { connectionId: SECOND_ID, reason: "retry_exhausted" },
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.payload, {
      connectionId: SECOND_ID,
      reason: "retry_exhausted",
      limit: 25,
      requeued: 3,
    });
    assert.deepEqual(runtime.calls.journalRequeues, [{
      connectionId: SECOND_ID,
      reason: "retry_exhausted",
      limit: 25,
    }]);
  } finally {
    server.close();
  }
});
