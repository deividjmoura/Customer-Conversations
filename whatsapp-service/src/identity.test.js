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
