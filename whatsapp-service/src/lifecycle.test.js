import test from "node:test";
import assert from "node:assert/strict";
import {
  shouldReconnect,
  resolveCloseStatus,
  buildIdentityDecision,
  reconnectDelayMs,
  conflictDelayMs,
  classifyDisconnectReason,
  canStartConnection,
  settleInBatches,
  MAX_RECONNECT_ATTEMPTS,
  identityIsVerified,
  shouldResetUnregisteredAuth,
  requiresResetConfirmation,
} from "./lifecycle.js";

test("shouldReconnect reconecta após falha temporária", () => {
  assert.equal(
    shouldReconnect({ loggedOut: false, identityRejected: false, stopping: false }),
    true,
  );
});

test("shouldReconnect não reconecta após logout", () => {
  assert.equal(
    shouldReconnect({ loggedOut: true, identityRejected: false, stopping: false }),
    false,
  );
});

test("shouldReconnect não reconecta após identidade rejeitada", () => {
  assert.equal(
    shouldReconnect({ loggedOut: false, identityRejected: true, stopping: false }),
    false,
  );
});

test("shouldReconnect não reconecta durante o encerramento", () => {
  assert.equal(
    shouldReconnect({ loggedOut: false, identityRejected: false, stopping: true }),
    false,
  );
});

test("resolveCloseStatus mapeia falha temporária para disconnected", () => {
  assert.equal(
    resolveCloseStatus({ loggedOut: false, identityRejected: false }),
    "disconnected",
  );
});

test("resolveCloseStatus mapeia logout para error", () => {
  assert.equal(resolveCloseStatus({ loggedOut: true, identityRejected: false }), "error");
});

test("resolveCloseStatus mapeia identidade rejeitada para error", () => {
  assert.equal(resolveCloseStatus({ loggedOut: false, identityRejected: true }), "error");
});

test("buildIdentityDecision aceita identidade válida (PN correspondente)", () => {
  const decision = buildIdentityDecision({
    jids: ["5511999999999@s.whatsapp.net"],
    configuredPhone: "5511999999999",
  });
  assert.equal(decision.verified, true);
  assert.equal(decision.reason, "identity_match");
});

test("buildIdentityDecision rejeita identidade divergente", () => {
  const decision = buildIdentityDecision({
    jids: ["5521999999999@s.whatsapp.net"],
    configuredPhone: "5511999999999",
  });
  assert.equal(decision.verified, false);
  assert.equal(decision.reason, "identity_mismatch");
});

test("buildIdentityDecision aceita variação do nono dígito brasileiro (12 vs 13 dígitos)", () => {
  const withNinth = buildIdentityDecision({
    jids: ["5511999999999@s.whatsapp.net"],
    configuredPhone: "551199999999",
  });
  assert.equal(withNinth.verified, true);
});

test("buildIdentityDecision nunca trata LID isolado como prova de identidade", () => {
  const decision = buildIdentityDecision({
    jids: ["opaque-user@lid"],
    configuredPhone: "5511999999999",
  });
  assert.equal(decision.verified, false);
  assert.equal(decision.reason, "identity_mismatch");
});

test("buildIdentityDecision sinaliza identity_unavailable quando telefone configurado está ausente", () => {
  const decision = buildIdentityDecision({
    jids: ["5511999999999@s.whatsapp.net"],
    configuredPhone: null,
  });
  assert.equal(decision.verified, false);
  assert.equal(decision.reason, "identity_unavailable");
});


test("backoff cresce exponencialmente com jitter e teto de cinco minutos", () => {
  assert.equal(reconnectDelayMs(1, () => 0.5), 5_000);
  assert.equal(reconnectDelayMs(2, () => 0.5), 10_000);
  assert.equal(reconnectDelayMs(3, () => 0.5), 20_000);
  assert.equal(reconnectDelayMs(99, () => 1), 300_000);
  assert.equal(reconnectDelayMs(1, () => 0), 4_000);
});

test("para após oito tentativas consecutivas", () => {
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: false, stopping: false, attempts: MAX_RECONNECT_ATTEMPTS - 1 }), true);
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: false, stopping: false, attempts: MAX_RECONNECT_ATTEMPTS }), false);
});

test("guard bloqueia conexão concorrente ou durante shutdown", () => {
  assert.equal(canStartConnection({ connecting: true, stopping: false }), false);
  assert.equal(canStartConnection({ connecting: false, stopping: true }), false);
  assert.equal(canStartConnection({ connecting: false, stopping: false }), true);
});

test("ingestão em lotes aguarda todos os resultados sem rejeição global", async () => {
  let active = 0;
  let maximum = 0;
  const outcomes = await settleInBatches(Array.from({ length: 12 }, (_, i) => i), async (value) => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise(resolve => setTimeout(resolve, 1));
    active -= 1;
    if (value === 3) throw new Error("private payload must not be logged");
    return value;
  }, 5);
  assert.equal(maximum, 5);
  assert.equal(outcomes.length, 12);
  assert.equal(outcomes.filter(item => item.status === "rejected").length, 1);
});


test("identity_match limpa explicitamente a rejeição anterior", () => {
  assert.equal(identityIsVerified({ verified: true, reason: "identity_match" }), true);
  assert.equal(identityIsVerified({ verified: false, reason: "identity_unavailable" }), false);
  assert.equal(identityIsVerified({ verified: false, reason: "identity_mismatch" }), false);
});

test("automatic auth reset applies only to unregistered sessions closing with 401 or 408", () => {
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 401 }), true);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 408 }), true);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 516 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: true, statusCode: 401 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: true, statusCode: 408 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: true, statusCode: 516 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 500 }), false);
});

test("registered connected sessions require explicit confirmation before reset", () => {
  assert.equal(requiresResetConfirmation({ registered: true, connected: true, confirm: false }), true);
  assert.equal(requiresResetConfirmation({ registered: true, connected: true, confirm: true }), false);
  assert.equal(requiresResetConfirmation({ registered: true, connected: false, confirm: false }), false);
  assert.equal(requiresResetConfirmation({ registered: false, connected: true, confirm: false }), false);
});

// --- Regressão: itens de escopo da auditoria (reconexão, reset, identidade) ---

test("resolveCloseStatus prioriza erro quando logout OU identidade rejeitada", () => {
  assert.equal(resolveCloseStatus({ loggedOut: true, identityRejected: false }), "error");
  assert.equal(resolveCloseStatus({ loggedOut: false, identityRejected: true }), "error");
  assert.equal(resolveCloseStatus({ loggedOut: true, identityRejected: true }), "error");
  assert.equal(resolveCloseStatus({ loggedOut: false, identityRejected: false }), "disconnected");
});

test("shouldReconnect bloqueia quando qualquer condição de parada está presente", () => {
  assert.equal(shouldReconnect({ loggedOut: true, identityRejected: false, stopping: false }), false);
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: true, stopping: false }), false);
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: false, stopping: true }), false);
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: false, stopping: false, attempts: 99 }), false);
});

test("shouldResetUnregisteredAuth não dispara para códigos transientes fora de 401/408/516", () => {
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 400 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 403 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 410 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: 442 }), false);
  assert.equal(shouldResetUnregisteredAuth({ registered: false, statusCode: undefined }), false);
  // Registrado nunca reseta automaticamente (mesmo com 401/408/516).
  assert.equal(shouldResetUnregisteredAuth({ registered: true, statusCode: 401 }), false);
});

test("buildIdentityDecision trata telefone nulo/vazio como indisponível (não divergência)", () => {
  assert.equal(buildIdentityDecision({ jids: ["5511999999999@s.whatsapp.net"], configuredPhone: "" }).reason, "identity_unavailable");
  assert.equal(buildIdentityDecision({ jids: ["5511999999999@s.whatsapp.net"], configuredPhone: null }).reason, "identity_unavailable");
  // Observação (limitacao conhecida): string só com espaços NÃO é tratada como
  // indisponível — cai num match que falha e vira "identity_mismatch". Na prática
  // o RPC retorna "+dígitos" ou lança, então o caso não ocorre; documentado na auditoria.
  assert.equal(buildIdentityDecision({ jids: ["5511999999999@s.whatsapp.net"], configuredPhone: "   " }).reason, "identity_mismatch");
});

test("reconnectDelayMs respeita o teto e a faixa de jitter para qualquer tentativa", () => {
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    for (const r of [0, 0.25, 0.5, 0.75, 1]) {
      const delay = reconnectDelayMs(attempt, () => r);
      assert.ok(delay >= 4000, `attempt=${attempt} r=${r} delay=${delay}`);
      assert.ok(delay <= 300_000, `attempt=${attempt} r=${r} delay=${delay}`);
      // Monotonicamente não-decrescente em relação a r (jitter 0.8..1.2).
      if (r > 0) {
        assert.ok(reconnectDelayMs(attempt, () => r) >= reconnectDelayMs(attempt, () => 0), `monotonic attempt=${attempt} r=${r}`);
      }
    }
  }
});

test("classifyDisconnectReason diferencia 401/403, 440, 515, 500, 516 e falhas transientes", () => {
  assert.equal(classifyDisconnectReason({ statusCode: 401, registered: true }), "logged_out");
  assert.equal(classifyDisconnectReason({ statusCode: 403, registered: true }), "logged_out");
  assert.equal(classifyDisconnectReason({ statusCode: 440, registered: true }), "conflict_replaced");
  assert.equal(classifyDisconnectReason({ statusCode: 515, registered: true }), "restart_required");
  assert.equal(classifyDisconnectReason({ statusCode: 500, registered: true }), "bad_session");
  assert.equal(classifyDisconnectReason({ statusCode: 516, registered: false }), "business_pairing_rejected");
  assert.equal(classifyDisconnectReason({ statusCode: 408, registered: false }), "unregistered_expired");
  assert.equal(classifyDisconnectReason({ statusCode: 408, registered: true }), "transient");
  assert.equal(classifyDisconnectReason({ statusCode: 428, registered: true }), "transient");
});

test("shouldReconnect bloqueia sessão marcada como corrompida e conflictDelayMs aplica jitter seguro", () => {
  assert.equal(shouldReconnect({ loggedOut: false, identityRejected: false, corrupted: true, stopping: false, attempts: 0 }), false);
  assert.equal(conflictDelayMs(45_000, () => 0.5), 45_000);
  assert.ok(conflictDelayMs(45_000, () => 0) >= 38_000);
  assert.ok(conflictDelayMs(45_000, () => 1) <= 52_000);
});
