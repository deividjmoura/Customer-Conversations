import test from "node:test";
import assert from "node:assert/strict";
import {
  shouldReconnect,
  resolveCloseStatus,
  buildIdentityDecision,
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
