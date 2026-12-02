import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  isSafeConnectionId,
  normalizePairingPhone,
  resolveConnectionAuthDirectory,
} from "./multi-session-helpers.js";

const primaryId = "afa33516-72ea-46d9-8850-37eb3d1fa157";
const secondaryId = "d5ed6642-f801-48c8-bbd4-53c58a91b65b";

test("accepts canonical UUID connection IDs and rejects malformed values", () => {
  assert.equal(isSafeConnectionId(primaryId), true);
  assert.equal(isSafeConnectionId("not-a-uuid"), false);
  assert.equal(isSafeConnectionId("../outside-storage"), false);
  assert.equal(isSafeConnectionId("a".repeat(36)), false);
});

test("preserves the legacy auth directory and isolates every additional account", () => {
  const root = "/app/data/whatsapp-auth";
  assert.equal(resolveConnectionAuthDirectory(root, primaryId, primaryId), root);
  assert.equal(
    resolveConnectionAuthDirectory(root, primaryId, secondaryId),
    join("/app/data/whatsapp-auth.connections", secondaryId),
  );
  assert.throws(
    () => resolveConnectionAuthDirectory(root, primaryId, "../outside-storage"),
    /Invalid WhatsApp connection ID/,
  );
});

test("normalizes phone input without accepting it as validated prematurely", () => {
  assert.equal(normalizePairingPhone("+55 (47) 99616-2721"), "5547996162721");
  assert.equal(normalizePairingPhone("abc"), "");
  assert.equal(normalizePairingPhone(null), "");
});
