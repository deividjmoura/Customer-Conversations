import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { IngestionJournal, journalId } from "./ingestion-journal.js";

test("arquivo de backup restaura WAL criptografado e chave para replay isolado", async () => {
  const root = await mkdtemp(join(tmpdir(), "cc-dr-"));
  const live = join(root, "live");
  const restored = join(root, "restored");
  const id = journalId("test-connection", "test-message");
  const payload = { connectionId: "test-connection", event: { content: "sensitive test message" } };
  try {
    await mkdir(live);
    const journal = new IngestionJournal({ directory: join(live, ".ingestion"), process: async () => {} });
    await journal.stage(id, payload);
    await writeFile(join(live, "creds.json.bak"), '{"synthetic":true}');
    const encrypted = await readFile(join(live, ".ingestion", `${id}.wal`), "utf8");
    assert.equal(encrypted.includes(payload.event.content), false);
    execFileSync("tar", ["-czf", join(root, "backup.tar.gz"), "-C", live, "."]);
    await mkdir(restored);
    execFileSync("tar", ["-xzf", join(root, "backup.tar.gz"), "-C", restored]);
    assert.equal(await readFile(join(restored, "creds.json.bak"), "utf8"), '{"synthetic":true}');
    const received = [];
    const replay = new IngestionJournal({ directory: join(restored, ".ingestion"), process: async (entry) => received.push(entry) });
    await replay.flush();
    assert.deepEqual(received, [payload]);
    assert.equal(replay.pending, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
