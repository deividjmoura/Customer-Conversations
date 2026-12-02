import test from "node:test";
import assert from "node:assert/strict";
import { ownerIdentityMatchesPhone } from "./identity.js";

test("accepts the configured phone-number JID", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["5511999999999@s.whatsapp.net"], "+5511999999999"),
    true,
  );
});

test("accepts Brazilian mobile JID with the legacy ninth-digit variant", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["551199999999@s.whatsapp.net"], "+5511999999999"),
    true,
  );
});

test("accepts the current ninth-digit JID when the stored number is legacy", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["5511999999999@s.whatsapp.net"], "+551199999999"),
    true,
  );
});

test("never treats a LID as phone identity", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["opaque-user@lid"], "+5511999999999"),
    false,
  );
});

test("rejects mismatched and invalid configured numbers", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["5521999999999@s.whatsapp.net"], "+5511999999999"),
    false,
  );
  assert.equal(
    ownerIdentityMatchesPhone(["5511999999999@s.whatsapp.net"], "not-a-phone"),
    false,
  );
});

// --- Regressão: isolamento de identidade / formatos de telefone (escopo #6, #10) ---

test("matches a non-Brazilian number exactly and rejects a different one", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["15125551234@s.whatsapp.net"], "+15125551234"),
    true,
  );
  assert.equal(
    ownerIdentityMatchesPhone(["15125559999@s.whatsapp.net"], "+15125551234"),
    false,
  );
});

test("accepts the c.us (US) domain variant", () => {
  assert.equal(
    ownerIdentityMatchesPhone(["15125551234@c.us"], "+15125551234"),
    true,
  );
});

test("returns false for empty or garbage jid arrays", () => {
  assert.equal(ownerIdentityMatchesPhone([], "+5511999999999"), false);
  assert.equal(ownerIdentityMatchesPhone(["not-a-jid", null, undefined], "+5511999999999"), false);
  assert.equal(ownerIdentityMatchesPhone("5511999999999@s.whatsapp.net", "+5511999999999"), false);
});

test("matches when any one of several jids is the configured phone", () => {
  assert.equal(
    ownerIdentityMatchesPhone(
      ["99999999999@s.whatsapp.net", "opaque-user@lid", "5511999999999@s.whatsapp.net"],
      "+5511999999999",
    ),
    true,
  );
});

test("normalizes configured phone with/without plus and surrounding spaces", () => {
  assert.equal(ownerIdentityMatchesPhone(["5511999999999@s.whatsapp.net"], "5511999999999"), true);
  assert.equal(ownerIdentityMatchesPhone(["5511999999999@s.whatsapp.net"], " +5511999999999 "), true);
});
