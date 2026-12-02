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

// --- Regressão: autorização e timeout (escopo #3, #10) ---

test("rejects when the expected token is missing or empty", () => {
  assert.equal(matchesBearerToken("Bearer secret-token", undefined), false);
  assert.equal(matchesBearerToken("Bearer secret-token", ""), false);
  assert.equal(matchesBearerToken(undefined, undefined), false);
});

test("rejects a token embedded in a longer string (length mismatch safe-compare)", () => {
  // timingSafeEqual throws on differing lengths; the guard must return false.
  assert.equal(matchesBearerToken("Bearer secret-tokenX", "secret-token"), false);
});

test("rejects when the underlying promise rejects before the timeout", async () => {
  await assert.rejects(
    promiseWithTimeout(Promise.reject(new Error("boom")), 100),
    /boom/,
  );
});
