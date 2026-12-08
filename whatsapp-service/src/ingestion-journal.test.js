import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCipheriv, randomBytes } from "node:crypto";
import { decodeMediaKeyBase64, IngestionJournal, journalId } from "./ingestion-journal.js";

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


test("falha de download de mídia preserva o WAL e não bloqueia mensagens sem mídia", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-media-fairness-"));
  const clock = { value: 0 };
  const ids = [journalId("media-first"), journalId("text-second")].sort();
  const mediaId = ids[0];
  const textId = ids[1];
  const persisted = [];
  let mediaAttempts = 0;
  const journal = new IngestionJournal({
    directory,
    now: () => clock.value,
    process: async (data) => {
      if (data.event.message_type === "image") {
        mediaAttempts += 1;
        throw Object.assign(new Error("synthetic download failure"), {
          code: "media_download_failed",
          reason: "media_download_failed",
        });
      }
      persisted.push(data.event.external_message_id);
    },
  });

  try {
    await journal.stage(mediaId, {
      connectionId: "connection-a",
      event: { external_message_id: "image-1", message_type: "image" },
    });
    await journal.stage(textId, {
      connectionId: "connection-a",
      event: { external_message_id: "text-1", message_type: "text" },
    });

    await journal.flush();
    assert.deepEqual(persisted, ["text-1"], "texto deve ser processado mesmo quando a mídia anterior falha");
    assert.equal(mediaAttempts, 1);
    assert.equal(journal.pending, 1, "o WAL da mídia não pode ser removido");
    const retained = await journal.read(mediaId);
    assert.equal(retained.payload.event.external_message_id, "image-1");
    assert.equal(retained.attempts, 1);
    assert.equal(retained.nextAttempt, 2_000);

    await journal.flush();
    assert.equal(mediaAttempts, 1, "backoff deve impedir uma nova tentativa imediata");

    clock.value = 2_500;
    await journal.flush();
    assert.equal(mediaAttempts, 2, "a mídia continua recuperável após o backoff");
    assert.deepEqual(persisted, ["text-1"], "o texto já persistido não deve ser repetido");
    assert.equal(journal.pending, 1);
    assert.equal(journal.healthy, true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("WAL preserva Uint8Array de mediaKey como bytes após reinício", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-media-key-"));
  const key = new Uint8Array(Array.from({ length: 32 }, (_, index) => (index * 7) % 256));
  const original = {
    connectionId: "connection-a",
    raw: { message: { imageMessage: { mediaKey: key } } },
    event: { external_message_id: "media-key-roundtrip" },
  };
  const id = journalId("connection-a", "chat", "media-key-roundtrip");
  const journal = new IngestionJournal({
    directory,
    process: async () => { throw new Error("keep record for recovery"); },
  });
  try {
    await assert.rejects(journal.submit(id, original), /keep record/);
    const restarted = new IngestionJournal({ directory, process: async () => {} });
    await restarted.init();
    const recovered = await restarted.read(id);
    const mediaKey = recovered.payload.raw.message.imageMessage.mediaKey;
    assert(Buffer.isBuffer(mediaKey));
    assert.deepEqual([...mediaKey], [...key]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("WAL recupera mediaKey numérica de registros legados sem converter objetos arbitrários", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-media-key-legacy-"));
  const numericKey = Object.fromEntries(Array.from({ length: 32 }, (_, index) => [String(index), (index * 11) % 256]));
  const id = journalId("legacy-media-key");
  const journal = new IngestionJournal({ directory, process: async () => {} });
  try {
    await journal.init();
    await journal.write(id, {
      raw: {
        message: {
          imageMessage: {
            mediaKey: numericKey,
            unrelated: Object.fromEntries([[ "0", 1 ], [ "1", 2 ]]),
          },
        },
      },
    });
    const recovered = await journal.read(id);
    assert(Buffer.isBuffer(recovered.raw.message.imageMessage.mediaKey));
    assert.deepEqual([...recovered.raw.message.imageMessage.mediaKey], Array.from({ length: 32 }, (_, index) => (index * 11) % 256));
    assert.deepEqual(recovered.raw.message.imageMessage.unrelated, { "0": 1, "1": 2 });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("mediaKey Base64 estrito de 32 bytes é convertido; valores inválidos não são alterados", () => {
  const original = Buffer.from(Array.from({ length: 32 }, (_, index) => (index * 13) % 256));
  const base64 = original.toString("base64");
  assert.deepEqual(decodeMediaKeyBase64(base64), original);
  const base64Url = base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  assert.deepEqual(decodeMediaKeyBase64(base64Url), original);
  assert.equal(decodeMediaKeyBase64("A".repeat(44)), null);
  assert.equal(decodeMediaKeyBase64("not-base64-media-key"), null);
  assert.equal(decodeMediaKeyBase64(""), null);
});

test("WAL grava mediaKey Base64 como bytes e recupera strings legadas", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-media-key-base64-"));
  const originalKey = Buffer.from(Array.from({ length: 32 }, (_, index) => (index * 17) % 256));
  const encodedKey = originalKey.toString("base64");
  const journal = new IngestionJournal({ directory, process: async () => { throw new Error("keep"); } });
  const newId = journalId("media-key-base64-new");
  const legacyId = journalId("media-key-base64-legacy");
  const invalidId = journalId("media-key-base64-invalid");
  const invalidKey = "A".repeat(44);
  try {
    await assert.rejects(journal.submit(newId, {
      raw: { message: { imageMessage: { mediaKey: encodedKey } } },
      event: { external_message_id: "new-base64-key" },
    }), /keep/);
    const current = await journal.read(newId);
    assert(Buffer.isBuffer(current.payload.raw.message.imageMessage.mediaKey));
    assert.deepEqual(current.payload.raw.message.imageMessage.mediaKey, originalKey);

    await assert.rejects(journal.submit(invalidId, {
      raw: { message: { imageMessage: { mediaKey: invalidKey } } },
      event: { external_message_id: "invalid-base64-key" },
    }), /keep/);
    const invalid = await journal.read(invalidId);
    assert.equal(invalid.payload.raw.message.imageMessage.mediaKey, invalidKey);

    const legacyRecord = { raw: { message: { imageMessage: { mediaKey: encodedKey } } } };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", journal.key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(legacyRecord)), cipher.final()]);
    await writeFile(join(directory, `${legacyId}.wal`), Buffer.concat([iv, cipher.getAuthTag(), body]));
    const recovered = await journal.read(legacyId);
    assert(Buffer.isBuffer(recovered.raw.message.imageMessage.mediaKey));
    assert.deepEqual(recovered.raw.message.imageMessage.mediaKey, originalKey);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("erros permanentes de validação são colocados em quarentena sem apagar o WAL nem repetir em loop", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-quarantine-"));
  const id = journalId("connection-a", "chat", "invalid-stanza");
  let attempts = 0;
  let shouldFail = true;
  const journal = new IngestionJournal({
    directory,
    process: async () => {
      attempts += 1;
      if (shouldFail) {
        throw Object.assign(new Error("invalid external id"), {
          code: "invalid_external_message_id",
        });
      }
    },
  });
  try {
    await assert.rejects(journal.submit(id, payload));
    const quarantined = await journal.read(id);
    assert.equal(quarantined.quarantined, true);
    assert.equal(quarantined.terminalReason, "invalid_external_message_id");
    assert.equal(journal.pending, 1);
    await journal.flush();
    assert.equal(attempts, 1, "registro em quarentena não deve ser reprocessado automaticamente");
    await journal.submit(id, payload);
    assert.equal(attempts, 1, "evento duplicado não pode contornar a quarentena");
    shouldFail = false;
    assert.equal(await journal.requeueQuarantined({ reason: "invalid_external_message_id" }), 1);
    await journal.flush();
    assert.equal(attempts, 2);
    assert.equal(journal.pending, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("respostas HTTP 4xx permanentes são preservadas em quarentena; 429 continua transitório", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-http-quarantine-"));
  const permanentId = journalId("connection-a", "chat", "permanent");
  const transientId = journalId("connection-a", "chat", "rate-limit");
  let permanentAttempts = 0;
  let transientAttempts = 0;
  const journal = new IngestionJournal({
    directory,
    process: async (data) => {
      if (data.event.external_message_id === "permanent") {
        permanentAttempts += 1;
        throw Object.assign(new Error("bad request"), { status: 400 });
      }
      transientAttempts += 1;
      throw Object.assign(new Error("rate limited"), { status: 429 });
    },
  });
  try {
    await assert.rejects(journal.submit(permanentId, {
      connectionId: "connection-a",
      event: { external_message_id: "permanent", message_type: "text" },
    }));
    await assert.rejects(journal.submit(transientId, {
      connectionId: "connection-a",
      event: { external_message_id: "rate-limit", message_type: "text" },
    }));
    assert.equal((await journal.read(permanentId)).quarantined, true);
    assert.equal((await journal.read(transientId)).quarantined, undefined);
    await journal.flush();
    assert.equal(permanentAttempts, 1);
    assert.equal(transientAttempts, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("retry transitório atinge limite, entra em quarentena e só volta por replay explícito", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-retry-exhausted-"));
  const clock = { value: 0 };
  const id = journalId("connection-a", "chat", "retry-exhausted");
  let attempts = 0;
  const journal = new IngestionJournal({
    directory,
    now: () => clock.value,
    process: async () => {
      attempts += 1;
      throw Object.assign(new Error("temporary upstream failure"), { code: "ECONNRESET" });
    },
  });
  try {
    await assert.rejects(journal.submit(id, payload));
    for (let i = 1; i < 100; i += 1) {
      const record = await journal.read(id);
      clock.value = record.nextAttempt;
      await journal.flush();
    }
    const exhausted = await journal.read(id);
    assert.equal(exhausted.attempts, 100);
    assert.equal(exhausted.quarantined, true);
    assert.equal(exhausted.terminalReason, "retry_exhausted");
    assert.equal(attempts, 100);
    await journal.flush();
    assert.equal(attempts, 100, "não deve haver novo ciclo automático após esgotar tentativas");
    assert.equal(await journal.requeueQuarantined({ reason: "retry_exhausted" }), 1);
    assert.equal((await journal.read(id)).quarantined, undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("replay de quarentena respeita o limite de lote e preserva o restante", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wal-requeue-limit-"));
  const ids = ["one", "two", "three"].map((value) => journalId("connection-a", "chat", value));
  const journal = new IngestionJournal({
    directory,
    process: async () => {
      throw Object.assign(new Error("permanent validation failure"), {
        code: "invalid_external_message_id",
      });
    },
  });
  try {
    for (const id of ids) await assert.rejects(journal.submit(id, payload));
    assert.equal(await journal.requeueQuarantined({ connectionId: "connection-a", limit: 2 }), 2);
    const records = await Promise.all(ids.map((id) => journal.read(id)));
    assert.equal(records.filter((record) => record.quarantined).length, 1);
    assert.equal(records.filter((record) => !record.quarantined).length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
