import test from "node:test";
import assert from "node:assert/strict";
import { matchesBearerToken, promiseWithTimeout } from "./http-helpers.js";

test("bearer token comparison accepts exact token and rejects mismatches", () => {
  assert.equal(matchesBearerToken("Bearer secret-token", "secret-token"), true);
  assert.equal(matchesBearerToken("Bearer other-token", "secret-token"), false);
  assert.equal(matchesBearerToken(undefined, "secret-token"), false);
  assert.equal(matchesBearerToken("Bearer secret-token", ""), false);
});

test("pairing promise timeout rejects boundedly", async () => {
  await assert.rejects(
    promiseWithTimeout(new Promise(() => {}), 5),
    /operation_timeout/,
  );
});

test("pairing promise returns before timeout", async () => {
  assert.equal(await promiseWithTimeout(Promise.resolve("pairing-code"), 100), "pairing-code");
});
