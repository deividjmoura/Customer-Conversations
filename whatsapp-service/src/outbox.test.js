// Testes da máquina de estados do outbox (Frente 5). Regras puras: sem
// socket, sem banco, sem timers — deterministicidade total.
import test from "node:test";
import assert from "node:assert/strict";
import {
  OUTBOX_STATES,
  OUTBOX_SWEEP_STATES,
  canTransitionOutbox,
  classifyDispatchError,
  deliveryStatusOf,
  isOutboxState,
  normalizeOutboxIdempotencyKey,
  normalizeSendTarget,
  classifyJid,
  chatTypeForJid,
  outboxRetryDelayMs,
  outboxSweepAction,
  resolveAmbiguousOutcome,
} from "./outbox.js";

test("a máquina de estados permite apenas as transições projetadas", () => {
  // Transições legais.
  assert.equal(canTransitionOutbox("pending", "sent"), true);
  assert.equal(canTransitionOutbox("pending", "failed"), true);
  assert.equal(canTransitionOutbox("pending", "ambiguous"), true);
  assert.equal(canTransitionOutbox("sent", "persist_pending"), true);
  assert.equal(canTransitionOutbox("sent", "completed"), true);
  assert.equal(canTransitionOutbox("persist_pending", "completed"), true);
  assert.equal(canTransitionOutbox("ambiguous", "sent"), true);
  assert.equal(canTransitionOutbox("ambiguous", "completed"), true);
  assert.equal(canTransitionOutbox("ambiguous", "failed"), true);

  // O envio nunca volta para pending a partir de um estado ambíguo: esta é a
  // garantia estrutural de que o reconciliador NUNCA reenvia mensagem.
  assert.equal(canTransitionOutbox("ambiguous", "pending"), false);
  // Estados terminais.
  assert.equal(canTransitionOutbox("completed", "pending"), false);
  assert.equal(canTransitionOutbox("completed", "failed"), false);
  assert.equal(canTransitionOutbox("failed", "pending"), false);
  // persist_pending só conclui (reenvio é proibido; reenvio duplicaria).
  assert.equal(canTransitionOutbox("persist_pending", "failed"), false);
  assert.equal(canTransitionOutbox("persist_pending", "ambiguous"), false);
  assert.equal(canTransitionOutbox("sent", "pending"), false);
});

test("todo estado listado é conhecido e o sweep cobre os não terminais", () => {
  for (const state of OUTBOX_SWEEP_STATES) {
    assert.equal(isOutboxState(state), true);
  }
  assert.deepEqual([...OUTBOX_SWEEP_STATES].sort(), ["ambiguous", "pending", "persist_pending", "sent"]);
  assert.equal(OUTBOX_SWEEP_STATES.includes("completed"), false);
  assert.equal(OUTBOX_SWEEP_STATES.includes("failed"), false);
});

test("classifyDispatchError separa timeout (ambíguo) de falha segura", () => {
  const timeout = new Error("operation_timeout");
  assert.equal(classifyDispatchError(timeout), "ambiguous");
  // Timeout do promiseWithTimeout é sempre esta mensagem; qualquer outro
  // erro significa que o disparo não aconteceu (reenvio seguro).
  assert.equal(classifyDispatchError(new Error("socket closed")), "failed");
  assert.equal(classifyDispatchError(Object.assign(new Error("x"), { code: "ECONNRESET" })), "failed");
  assert.equal(classifyDispatchError(undefined), "failed");
});

test("outboxRetryDelayMs cresce de forma exponencial, com teto e jitter", () => {
  const noJitter = () => 0.5; // jitter neutro: 0.8 + 0.5*0.4 = 1.0
  assert.equal(outboxRetryDelayMs(1, noJitter), 2_000);
  assert.equal(outboxRetryDelayMs(2, noJitter), 4_000);
  assert.equal(outboxRetryDelayMs(3, noJitter), 8_000);
  // Teto de 5 minutos mesmo com tentativas absurdas.
  assert.equal(outboxRetryDelayMs(100, noJitter), 300_000);
  // Jitter entre 0.8x e 1.2x da base.
  assert.equal(outboxRetryDelayMs(1, () => 0), 1_600);
  assert.equal(outboxRetryDelayMs(1, () => 1), 2_400);
  // Attempts inválidos caem na primeira faixa.
  assert.equal(outboxRetryDelayMs(0, noJitter), 2_000);
  assert.equal(outboxRetryDelayMs(-5, noJitter), 2_000);
});

test("outboxSweepAction roteia cada estado sem nunca reenviar", () => {
  assert.equal(outboxSweepAction({ status: "pending" }), "mark_ambiguous");
  assert.equal(outboxSweepAction({ status: "sent" }), "replay_persistence");
  assert.equal(outboxSweepAction({ status: "persist_pending" }), "replay_persistence");
  assert.equal(outboxSweepAction({ status: "ambiguous" }), "resolve_ambiguous");
  assert.equal(outboxSweepAction({ status: "completed" }), "skip");
  assert.equal(outboxSweepAction(null), "skip");
});

test("resolveAmbiguousOutcome só decide após a carência ou com eco", () => {
  const grace = 600_000;
  assert.equal(
    resolveAmbiguousOutcome({ ageMs: 1_000, graceMs: grace, echoFound: false }),
    "retry_later",
  );
  assert.equal(
    resolveAmbiguousOutcome({ ageMs: 1_000, graceMs: grace, echoFound: true }),
    "completed",
  );
  assert.equal(
    resolveAmbiguousOutcome({ ageMs: grace + 1, graceMs: grace, echoFound: false }),
    "failed",
  );
  // Idade desconhecida nunca marca falha definitiva (evita reenvio indevido).
  assert.equal(
    resolveAmbiguousOutcome({ ageMs: Number.NaN, graceMs: grace, echoFound: false }),
    "retry_later",
  );
});

test("normalizeOutboxIdempotencyKey valida o contrato do banco", () => {
  assert.equal(normalizeOutboxIdempotencyKey("  chave-1  "), "chave-1");
  assert.equal(normalizeOutboxIdempotencyKey("x".repeat(200)), "x".repeat(200));
  assert.equal(normalizeOutboxIdempotencyKey("x".repeat(201)), null);
  assert.equal(normalizeOutboxIdempotencyKey("   "), null);
  assert.equal(normalizeOutboxIdempotencyKey("com\u0000controle"), null);
  assert.equal(normalizeOutboxIdempotencyKey(42), null);
  assert.equal(normalizeOutboxIdempotencyKey(null), null);
});

test("deliveryStatusOf mapeia estados internos para o contrato HTTP", () => {
  assert.equal(deliveryStatusOf("completed"), "completed");
  assert.equal(deliveryStatusOf("persist_pending"), "persist_pending");
  assert.equal(deliveryStatusOf("ambiguous"), "ambiguous");
  // Estados transitórios nunca chegam ao chamador como entrega concluída.
  assert.equal(deliveryStatusOf("pending"), "persist_pending");
  assert.equal(deliveryStatusOf("sent"), "persist_pending");
  assert.equal(deliveryStatusOf("failed"), "failed");
});
// ---------------------------------------------------------------------------
// Destinos tipados (individual | group | broadcast)
// ---------------------------------------------------------------------------

test("classifyJid distingue individual, grupo e lista (e recusa status@broadcast)", () => {
  assert.equal(classifyJid("554791111111@s.whatsapp.net"), "individual");
  assert.equal(classifyJid("120363000000000001@g.us"), "group");
  assert.equal(classifyJid("120363000000000002@broadcast"), "broadcast");
  // Status é @broadcast, mas NUNCA é um destino de lista válido.
  assert.equal(classifyJid("status@broadcast"), null);
  assert.equal(classifyJid("123@newsletter"), null);
  assert.equal(classifyJid("abc@g.us"), null);
  // 16 dígitos excede o limite do regex individual (8..15).
  assert.equal(classifyJid("1234567890123456@s.whatsapp.net"), null);
  assert.equal(classifyJid(null), null);
  assert.equal(classifyJid(42), null);
});

test("chatTypeForJid mapeia o JID canônico para o contrato de ingestão", () => {
  assert.equal(chatTypeForJid("554791111111@s.whatsapp.net"), "direct");
  assert.equal(chatTypeForJid("120363000000000001@g.us"), "group");
  assert.equal(chatTypeForJid("120363000000000002@broadcast"), "broadcast");
  // JID desconhecido cai para direct na ingestão; o normalizador recusa antes.
  assert.equal(chatTypeForJid("qualquer"), "direct");
});

test("normalizeSendTarget aceita string legado e objetos tipados", () => {
  // Legado: string = telefone individual.
  assert.deepEqual(normalizeSendTarget("554791111111"), {
    type: "individual",
    jid: "554791111111@s.whatsapp.net",
    phone: "554791111111",
  });
  assert.deepEqual(normalizeSendTarget("+55 (47) 91111-1111"), {
    type: "individual",
    jid: "5547911111111@s.whatsapp.net",
    phone: "5547911111111",
  });
  // Objeto tipado com telefone.
  assert.deepEqual(normalizeSendTarget({ type: "individual", phone: "554791111111" }), {
    type: "individual",
    jid: "554791111111@s.whatsapp.net",
    phone: "554791111111",
  });
  // Grupo e lista com JID canônico (tipo derivado).
  assert.deepEqual(normalizeSendTarget({ jid: "120363000000000001@g.us" }), {
    type: "group",
    jid: "120363000000000001@g.us",
  });
  assert.deepEqual(normalizeSendTarget({ type: "broadcast", jid: "120363000000000002@broadcast" }), {
    type: "broadcast",
    jid: "120363000000000002@broadcast",
  });
});

test("normalizeSendTarget recusa payloads inconsistentes ou perigosos", () => {
  // status@broadcast nunca é lista de transmissão.
  assert.equal(normalizeSendTarget({ jid: "status@broadcast" }), null);
  // Tipo declarado divergente do JID = manipulação de payload.
  assert.equal(normalizeSendTarget({ type: "group", phone: "554791111111" }), null);
  assert.equal(normalizeSendTarget({ type: "individual", jid: "120363000000000001@g.us" }), null);
  assert.equal(normalizeSendTarget({ type: "broadcast", jid: "120363000000000001@g.us" }), null);
  // Telefones inválidos.
  assert.equal(normalizeSendTarget("123"), null);
  assert.equal(normalizeSendTarget({ type: "individual", phone: "abc" }), null);
  // Tipos desconhecidos.
  assert.equal(normalizeSendTarget({ type: "newsletter", jid: "1@newsletter" }), null);
  assert.equal(normalizeSendTarget(null), null);
  assert.equal(normalizeSendTarget(42), null);
});
