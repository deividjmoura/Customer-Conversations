import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MultiSessionRuntime, CONFIGURED_IDENTITY_TTL_MS } from "./multi-session-runtime.js";
import { journalId } from "./ingestion-journal.js";
import { promiseWithTimeout } from "./http-helpers.js";

// Synthetic accounts only. No adapter, network, real socket, credentials or production journal.
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const PHONE_A = "15125550101";
const PHONE_B = "15125550102";
const logger = { info() {}, warn() {}, error() {}, child() { return this; } };
const unavailable = (error) => error.code === "identity_unavailable";
const mismatch = (error) => error.code === "ingestion_origin_unverified" && error.reason === "identity_mismatch";
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function socket(phone = PHONE_A) {
  return { user: { id: `${phone}@s.whatsapp.net` }, ended: false, end() { this.ended = true; } };
}
function payload(id, { connectionId = A, owner = PHONE_A, group = false } = {}) {
  return {
    connectionId, ownerJids: [`${owner}@s.whatsapp.net`], source: "history", origin: "history",
    raw: {
      key: { id, remoteJid: group ? "120363000000001@g.us" : "15125550999@s.whatsapp.net", fromMe: false,
        ...(group ? { participant: "15125550999@s.whatsapp.net" } : {}) },
      messageTimestamp: 1796122800, message: { conversation: "Synthetic cache regression" },
    },
  };
}
async function fixture(t, { load = (id) => id === A ? PHONE_A : PHONE_B, now = Date.now } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "wa-identity-cache-test-"));
  const queries = [], writes = [], statuses = [];
  const supabase = {
    getConfiguredPhone(id) { queries.push(id); return load(id); },
    async ingest(id, event) { writes.push({ id, event }); },
    async setStatus(id, status) { statuses.push({ id, status }); },
  };
  const runtime = new MultiSessionRuntime({
    config: { authDir: directory, multiSession: true, connectionId: A }, logger, supabase, identityNow: now,
  });
  const session = runtime.getSession(A);
  session.socket = socket();
  session.authState = { creds: { me: session.socket.user, registered: false } };
  t.after(async () => { await runtime.shutdown(); await rm(directory, { recursive: true, force: true }); });
  return { runtime, session, queries, writes, statuses, directory, supabase };
}

test("one configured identity lookup serves socket verification and many live/history records", async (t) => {
  const { runtime, session, queries, writes } = await fixture(t);
  await session.handleOpen(session.socket);
  for (let index = 0; index < 20; index++) {
    await runtime.processJournalRecord({ ...payload(`many-${index}`), source: index % 2 ? "live" : "history" });
  }
  assert.deepEqual(queries, [A]);
  assert.equal(writes.length, 20);
});

test("concurrent lookups return the SAME promise and concurrent records share the RPC", async (t) => {
  const gate = deferred();
  const { runtime, queries, writes } = await fixture(t, { load: () => gate.promise });
  const first = runtime.getConfiguredPhone(A);
  assert.equal(runtime.getConfiguredPhone(A), first);
  const events = Array.from({ length: 12 }, (_, index) => runtime.processJournalRecord(payload(`parallel-${index}`)));
  await Promise.resolve();
  assert.deepEqual(queries, [A]);
  gate.resolve(PHONE_A);
  await Promise.all([first, ...events]);
  assert.equal(writes.length, 12);
  assert.deepEqual(queries, [A]);
});

test("connections have independent promises, phones, caches and owner validation", async (t) => {
  const { runtime, queries, writes } = await fixture(t);
  runtime.getSession(B).socket = socket(PHONE_B);
  const a = runtime.getConfiguredPhone(A), b = runtime.getConfiguredPhone(B);
  assert.notEqual(a, b);
  assert.deepEqual(await Promise.all([a, b]), [PHONE_A, PHONE_B]);
  await Promise.all([runtime.processJournalRecord(payload("a")), runtime.processJournalRecord(payload("b", { connectionId: B, owner: PHONE_B }))]);
  await assert.rejects(runtime.processJournalRecord(payload("wrong-connection", { connectionId: B })), mismatch);
  assert.deepEqual(queries.sort(), [A, B]);
  assert.deepEqual(writes.map((write) => write.id).sort(), [A, B]);
});

test("socket and auth-state replacements invalidate even when a previous socket object is reused", async (t) => {
  const { runtime, session, queries } = await fixture(t);
  const old = session.socket;
  await runtime.getConfiguredPhone(A);
  session.socket = socket();
  await runtime.getConfiguredPhone(A);
  session.authState = { creds: {} };
  await runtime.getConfiguredPhone(A);
  session.socket = old;
  await runtime.getConfiguredPhone(A);
  assert.equal(queries.length, 4);
});

test("explicit registration invalidation fences old success without evicting a NEW pending lookup", async (t) => {
  const old = deferred(), fresh = deferred(); let count = 0;
  const { runtime, queries } = await fixture(t, { load: () => ++count === 1 ? old.promise : fresh.promise });
  const a = runtime.getConfiguredPhone(A);
  const rejected = assert.rejects(a, unavailable);
  await Promise.resolve();
  runtime.invalidateConfiguredIdentity(A);
  const b = runtime.getConfiguredPhone(A);
  await Promise.resolve();
  old.resolve(PHONE_A);
  await rejected;
  assert.equal(runtime.getConfiguredPhone(A), b);
  fresh.resolve(PHONE_B);
  assert.equal(await b, PHONE_B);
  await assert.rejects(runtime.processJournalRecord(payload("old-owner-after-edit")), mismatch);
  assert.deepEqual(queries, [A, A]);
});

test("old rejection cannot clear a new session's verified cache", async (t) => {
  const old = deferred(); let count = 0;
  const { runtime, session, queries } = await fixture(t, { load: () => ++count === 1 ? old.promise : PHONE_B });
  const pending = assert.rejects(runtime.getConfiguredPhone(A), unavailable);
  await Promise.resolve();
  session.socket = socket(PHONE_B);
  const current = runtime.getConfiguredPhone(A);
  assert.equal(await current, PHONE_B);
  old.reject(new Error("Synthetic old RPC failure"));
  await pending;
  assert.equal(runtime.getConfiguredPhone(A), current);
  assert.equal(queries.length, 2);
});

test("a delayed previous-session record cannot borrow the new socket identity or authorize its write", async (t) => {
  const old = deferred(); let count = 0;
  const { runtime, session, writes } = await fixture(t, { load: () => ++count === 1 ? old.promise : PHONE_B });
  const record = payload("old-in-flight");
  const pending = assert.rejects(runtime.processJournalRecord(record), unavailable);
  await Promise.resolve();
  session.socket = socket(PHONE_B);
  await session.handleOpen(session.socket);
  old.resolve(PHONE_A);
  await pending;
  await assert.rejects(runtime.processJournalRecord(record), mismatch);
  assert.deepEqual(record.ownerJids, [`${PHONE_A}@s.whatsapp.net`]);
  assert.equal(writes.length, 0);
  await runtime.processJournalRecord(payload("new-owner", { owner: PHONE_B }));
  assert.equal(writes.length, 1);
});

test("owner mismatch remains rejected even with a warm matching socket cache", async (t) => {
  const { runtime, session, queries, writes } = await fixture(t);
  await session.handleOpen(session.socket);
  await assert.rejects(runtime.processJournalRecord(payload("foreign-owner", { owner: PHONE_B })), mismatch);
  assert.equal(queries.length, 1);
  assert.equal(writes.length, 0);
});

for (const failure of [new Error("Synthetic RPC error"), Object.assign(new Error("Synthetic timeout"), { name: "TimeoutError" })]) {
  test(`${failure.name} fails closed, is not cached, and leaves the journal record intact for retry`, async (t) => {
    let fail = true;
    const { runtime, queries, writes, session } = await fixture(t, { load: () => { if (fail) throw failure; return PHONE_A; } });
    const record = payload(`failure-${failure.name}`);
    const id = journalId(A, record.raw.key.remoteJid, record.raw.key.id);
    await runtime.journal.stage(id, record);
    await assert.rejects(runtime.journal.attempt(id), (error) => unavailable(error) && error.cause === failure);
    assert.equal(runtime.journal.pending, 1);
    assert.deepEqual((await runtime.journal.read(id)).payload.ownerJids, record.ownerJids);
    assert.equal(writes.length, 0);
    assert.equal(session.configuredIdentity, null);
    fail = false;
    await runtime.journal.attempt(id);
    assert.equal(writes.length, 1);
    assert.equal(queries.length, 2);
    assert.equal(runtime.journal.pending, 0);
  });
}

for (const ownerJids of [undefined, [], ["opaque-owner@lid"]]) {
  test(`missing/insufficient original owner ${JSON.stringify(ownerJids)} stays pending despite a verified current socket`, async (t) => {
    const { runtime, session, queries, writes } = await fixture(t);
    await session.handleOpen(session.socket);
    const record = { ...payload("unproven"), ownerJids };
    const id = journalId(A, record.raw.key.remoteJid, record.raw.key.id);
    await runtime.journal.stage(id, record);
    await assert.rejects(runtime.journal.attempt(id), { code: "ingestion_origin_unverified" });
    assert.equal(runtime.journal.pending, 1);
    assert.deepEqual((await runtime.journal.read(id)).payload.ownerJids, ownerJids);
    assert.equal(queries.length, 1);
    assert.equal(writes.length, 0);
  });
}

test("LID-only socket is identity_mismatch, RPC failure is identity_unavailable, neither opens a connection", async (t) => {
  let fail = true;
  const { runtime, session, statuses, directory } = await fixture(t, { load: () => { if (fail) throw new Error("Synthetic unavailable"); return PHONE_A; } });
  await assert.rejects(runtime.getConfiguredPhone(A), unavailable);
  await session.handleOpen(session.socket);
  assert.equal(session.identityRejected, false);
  assert.equal(session.socket.ended, true);
  assert.equal(statuses.some((item) => item.status === "connected"), false);
  assert.equal(await stat(join(directory, "session.identity-rejected")).catch(() => null), null);
  fail = false;
  session.socket = { ...socket(), user: { lid: "opaque-owner@lid" } };
  await session.handleOpen(session.socket);
  assert.equal(session.identityRejected, true);
  assert.equal(session.socket.ended, true);
  assert.equal(statuses.at(-1).status, "error");
});

test("expired cache refreshes and never falls back to a stale phone on failure", async (t) => {
  let now = 100, fail = false, phone = PHONE_A;
  const { runtime, queries } = await fixture(t, { now: () => now, load: () => { if (fail) throw new Error("Synthetic refresh failure"); return phone; } });
  await runtime.getConfiguredPhone(A);
  now += CONFIGURED_IDENTITY_TTL_MS - 1;
  await runtime.getConfiguredPhone(A);
  assert.equal(queries.length, 1);
  now += 1; fail = true;
  await assert.rejects(runtime.getConfiguredPhone(A), unavailable);
  fail = false; phone = PHONE_B;
  assert.equal(await runtime.getConfiguredPhone(A), PHONE_B);
  assert.equal(queries.length, 3);
});

for (const value of [null, "", "invalid", {}, "123"]) {
  test(`unavailable/invalid configured identity ${JSON.stringify(value)} is never cached or authorized`, async (t) => {
    const { runtime, queries, writes } = await fixture(t, { load: () => value });
    await assert.rejects(runtime.processJournalRecord(payload("invalid-configured")), unavailable);
    await assert.rejects(runtime.getConfiguredPhone(A), unavailable);
    assert.equal(writes.length, 0);
    assert.equal(queries.length, 2);
  });
}

test("replacement during asynchronous enrichment fences the write and preserves original journal evidence", async (t) => {
  const group = deferred(), entered = deferred();
  const { runtime, session, writes } = await fixture(t);
  session.socket.groupMetadata = () => { entered.resolve(); return group.promise; };
  const record = payload("enrichment-race", { group: true });
  const id = journalId(A, record.raw.key.remoteJid, record.raw.key.id);
  await runtime.journal.stage(id, record);
  const pending = assert.rejects(runtime.journal.attempt(id), unavailable);
  await entered.promise;
  session.socket = socket(PHONE_B);
  group.resolve({ subject: "Synthetic group" });
  await pending;
  assert.equal(writes.length, 0);
  assert.equal(runtime.journal.pending, 1);
  assert.deepEqual((await runtime.journal.read(id)).payload.ownerJids, record.ownerJids);
});

test("late handleOpen success or failure cannot mark/close a replacement session", async (t) => {
  for (const reject of [false, true]) {
    const old = deferred(); let count = 0;
    const { session, statuses } = await fixture(t, { load: () => ++count === 1 ? old.promise : PHONE_B });
    const original = session.socket;
    const pending = session.handleOpen(original);
    await Promise.resolve();
    session.socket = socket(PHONE_B);
    const current = session.socket;
    await session.handleOpen(current);
    if (reject) old.reject(new Error("Synthetic delayed timeout")); else old.resolve(PHONE_A);
    await pending;
    assert.deepEqual(statuses, [{ id: A, status: "connected" }]);
    assert.equal(current.ended, false);
    assert.equal(session.identityRejected, false);
  }
});

test("reconnect invalidates before asynchronous lifecycle work even while the old socket still exists", async (t) => {
  const query = deferred(), markers = deferred();
  const { runtime, session } = await fixture(t, { load: () => query.promise });
  const original = session.socket;
  const pending = assert.rejects(runtime.getConfiguredPhone(A), unavailable);
  await Promise.resolve();
  session.removeMarker = () => markers.promise;
  session.connect = async () => { session.socket = socket(); return session.socket; };
  const reconnect = session.reconnect();
  assert.equal(session.socket, original);
  query.resolve(PHONE_A);
  await pending;
  markers.resolve();
  await reconnect;
});

test("disconnect, auth reset, pairing validation and shutdown discard configured identity", async (t) => {
  for (const action of ["disconnect", "reset", "pairing", "shutdown"]) {
    const { runtime, session, queries } = await fixture(t);
    await runtime.getConfiguredPhone(A);
    const old = session.configuredIdentity;
    session.clearAuthDirectory = async () => {}; // No auth operations: lifecycle/cache test only.
    session.connect = async () => null; // No socket creation or pairing network calls.
    if (action === "pairing") {
      await assert.rejects(session.performPairing(PHONE_B), { code: "phone_mismatch" });
      assert.equal(queries.length, 2);
    } else await session[action]();
    assert.equal(old.isCurrent(), false);
  }
});


test("a timed-out underlying lookup completing late cannot overwrite a successful retry", async (t) => {
  const late = deferred(); let count = 0;
  const { runtime, queries, writes } = await fixture(t, {
    load: () => ++count === 1 ? promiseWithTimeout(late.promise, 5) : PHONE_B,
  });
  await assert.rejects(runtime.processJournalRecord(payload("timeout-late")), unavailable);
  const fresh = runtime.getConfiguredPhone(A);
  assert.equal(await fresh, PHONE_B);
  late.resolve(PHONE_A);
  await Promise.resolve();
  assert.equal(runtime.getConfiguredPhone(A), fresh);
  await assert.rejects(runtime.processJournalRecord(payload("timeout-late")), mismatch);
  assert.equal(queries.length, 2);
  assert.equal(writes.length, 0);
});
