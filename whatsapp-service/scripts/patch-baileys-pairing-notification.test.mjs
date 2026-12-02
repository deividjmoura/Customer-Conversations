import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import {
  PATCH_MARKER,
  assertSupportedVersion,
  patchSource,
} from "./patch-baileys-pairing-notification.mjs";

function fixture() {
  return `switch (notificationType) {
case 'link_code_companion_reg':
  const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg')
  const ref = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_ref'))
  const primaryIdentityPublicKey = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub'))
  const primaryEphemeralPublicKeyWrapped = toRequiredBuffer(getBinaryNodeChildBuffer(linkCodeCompanionReg, 'link_code_pairing_wrapped_primary_ephemeral_pub'))
  break
case 'privacy_token':
  break
}`;
}

function runPatchedGuard(source, pairingData) {
  const markerIndex = source.indexOf(PATCH_MARKER);
  assert.notEqual(markerIndex, -1, "patch marker should exist");
  const end = source.indexOf("const ref = toRequiredBuffer", markerIndex);
  assert.notEqual(end, -1, "guard should be inserted before the first required buffer read");
  const guard = source
    .slice(markerIndex, end)
    .replace("break;", "return calls;");

  const executable = `
    (() => {
      const linkCodeCompanionReg = ${JSON.stringify(pairingData)};
      const calls = [];
      const getBinaryNodeChildBuffer = (node, field) => node?.[field] ?? null;
      const logger = { debug: (message) => calls.push(["debug", message]) };
      ${guard}
      calls.push(["original-pairing-handler"]);
      return calls;
    })()
  `;
  return JSON.parse(JSON.stringify(runInNewContext(executable)));
}

test("incomplete companion-reg notification is skipped before any buffer is required", () => {
  const { source } = patchSource(fixture());
  const calls = runPatchedGuard(source, {});
  assert.deepEqual(calls, [
    ["debug", "Ignoring incomplete link_code_companion_reg notification."],
  ]);
});

test("complete companion-reg notification continues into the original pairing flow", () => {
  const { source } = patchSource(fixture());
  const calls = runPatchedGuard(source, { primary_identity_pub: "identity-key" });
  assert.deepEqual(calls, [["original-pairing-handler"]]);
});

test("patch is idempotent", () => {
  const first = patchSource(fixture());
  const second = patchSource(first.source);
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(second.source, first.source);
});

test("unsupported Baileys versions fail closed", () => {
  assert.doesNotThrow(() => assertSupportedVersion("7.0.0"));
  assert.throws(() => assertSupportedVersion("7.0.1"), (error) => error.message.includes("expected @whiskeysockets/baileys 7.0.0"));
});

test("unexpected upstream source fails closed", () => {
  assert.throws(
    () => patchSource("case 'link_code_companion_reg': break; case 'privacy_token': break;"),
    /expected link_code_companion_reg node declaration/,
  );
});
