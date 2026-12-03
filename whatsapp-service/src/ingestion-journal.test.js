import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IngestionJournal, journalId } from "./ingestion-journal.js";

const payload = { connectionId: "connection-a", event: { content: "sensitive-message", external_message_id: "original-id" } };
test("WAL criptografado sobrevive reinício, aplica backoff e remove somente após persistir", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-test-"));
  const id = journalId("connection-a", "chat", "original-id");
  let clock = 0;
  let attempts = 0;
  const journal = new IngestionJournal({ directory, now: () => clock, process: async () => { attempts += 1; throw new Error("Supabase offline"); } });
  try {
    await assert.rejects(journal.submit(id, payload), /offline/);
    const bytes = await readFile(join(directory, `${id}.wal`));
    assert(!bytes.toString().includes("sensitive-message"));
    assert.equal((await stat(join(directory, `${id}.wal`))).mode & 0o777, 0o600);
    await journal.flush();
    assert.equal(attempts, 1);
    clock = 3000;
    const received = [];
    const restarted = new IngestionJournal({ directory, now: () => clock, process: async (data) => received.push(data) });
    await restarted.flush();
    assert.deepEqual(received, [payload]);
    assert.equal(restarted.pending, 0);
    assert.equal(restarted.recovered, 1);
    assert.equal((await readdir(directory)).filter((s) => s.endsWith(".wal")).length, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("replay com resultado ambíguo e duplicidade mantém a mesma identidade original", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-test-"));
  const rows = new Set();
  let fail = true;
  const journal = new IngestionJournal({ directory, process: async (data) => {
    rows.add(data.event.external_message_id);
    if (fail) throw new Error("response interrupted after commit");
  } });
  const id = journalId("a", "chat", "original-id");
  try {
    await assert.rejects(journal.submit(id, payload));
    fail = false;
    await Promise.all([journal.submit(id, payload), journal.submit(id, payload)]);
    assert.equal(rows.size, 1);
    assert.equal(journal.pending, 0);
    assert.notEqual(journalId("a", "chat", "id"), journalId("b", "chat", "id"));
    assert.notEqual(journalId("a", "chat", "id"), journalId("a", "other-chat", "id"));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("registro corrompido é preservado e sinaliza saúde degradada, nunca apagado", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-test-"));
  const id = journalId("a");
  const journal = new IngestionJournal({ directory, process: async () => assert.fail("must not run") });
  try {
    await journal.init();
    await writeFile(join(directory, `${id}.wal`), "corrupted");
    await journal.flush();
    assert.equal(journal.healthy, false);
    assert.equal((await readdir(directory)).includes(`${id}.wal`), true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("perda da chave não cria substituta nem destrói registros criptografados", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-test-"));
  const id = journalId("a");
  try {
    await writeFile(join(directory, `${id}.wal`), "encrypted record");
    const journal = new IngestionJournal({ directory, process: async () => {} });
    await assert.rejects(journal.init(), /journal_key_missing/);
    assert.equal(journal.healthy, false);
    assert.equal((await readdir(directory)).includes(".key"), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("eco upsert não elimina conclusão/bytes da entrega outbound já confirmada", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-test-"));
  const received = [];
  const id = journalId("a");
  const journal = new IngestionJournal({ directory, process: async (p) => received.push(p) });
  try {
    await journal.stage(id, { ...payload, raw: { key: { id: "original-id" } } });
    const confirmed = { ...payload, origin: "outbound", media: { buffer: Buffer.from("synthetic") }, completion: { mediaRequestId: "uuid" } };
    await journal.stage(id, confirmed);
    await journal.stage(id, { ...payload, raw: { key: { id: "original-id" } } });
    await journal.attempt(id);
    assert.equal(received[0].completion.mediaRequestId, "uuid");
    assert.equal(received[0].raw, undefined);
    assert(Buffer.isBuffer(received[0].media.buffer));
    assert.equal(journal.pending, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("prune remove somente registros aceitos e preserva corrompidos sem degradar saúde", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-prune-"));
  const keep = journalId("conn", "keep");
  const drop = journalId("conn", "drop");
  const journal = new IngestionJournal({ directory, process: async () => {} });
  try {
    await journal.init();
    await journal.write(keep, { hash: "h", state: "sending", createdAt: new Date().toISOString() });
    await journal.write(drop, { hash: "h", state: "persisted", createdAt: new Date(0).toISOString() });
    // corrupt file must be left alone and must NOT flip health during the scan.
    const corrupt = journalId("conn", "corrupt");
    await writeFile(join(directory, `${corrupt}.wal`), "not-valid-aes-gcm");
    const removed = await journal.prune((record) => record.state === "persisted");
    assert.equal(removed, 1);
    assert.equal(await journal.read(keep, { silent: true }) !== null, true);
    assert.equal(await journal.read(drop, { silent: true }), null);
    assert((await readdir(directory)).includes(`${corrupt}.wal`));
    assert.equal(journal.healthy, true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("leitura silenciosa não incrementa contador de ilegíveis nem marca insalubre", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-silent-"));
  const journal = new IngestionJournal({ directory, process: async () => {} });
  try {
    const corrupt = journalId("conn", "corrupt");
    await writeFile(join(directory, `${corrupt}.wal`), "not-valid-aes-gcm");
    await assert.rejects(journal.read(corrupt, { silent: true }));
    assert.equal(journal.healthy, true);
    assert.equal(journal.unreadable, 0);
    await assert.rejects(journal.read(corrupt));
    assert.equal(journal.healthy, false);
    assert.equal(journal.unreadable, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
