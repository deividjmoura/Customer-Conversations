// Testes da fila durável de ingestão (WAL): idempotência estrita pela chave
// (sessionId, remoteJid, externalMessageId), persistência entre "restarts",
// backoff, dead letter com motivo e contadores de overflow/corrupção.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DurableIngestionQueue,
  ingestionEntryKey,
  ingestionRetryDelayMs,
  rehydrateIngestionQueue,
} from "./ingestion-queue.js";

const silentLogger = {
  info() {},
  warn() {},
  error() {},
  debug() {},
  child() {
    return silentLogger;
  },
};

function entry(overrides = {}) {
  return {
    sessionId: "11111111-1111-4111-8111-111111111111",
    remoteJid: "5547999999999@s.whatsapp.net",
    externalMessageId: "MSG-1",
    source: "live",
    event: { external_message_id: "MSG-1", direction: "inbound", message_type: "text", content: "olá" },
    lastError: "http_500",
    ...overrides,
  };
}

async function withQueue(run, options = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), "wa-ingest-"));
  const recovered = [];
  const discarded = [];
  const queue = new DurableIngestionQueue({
    stateDir,
    logger: silentLogger,
    onRecovered: (record) => recovered.push(record),
    onDiscarded: (record) => discarded.push(record),
    ...options,
  });
  try {
    return await run({ queue, stateDir, recovered, discarded });
  } finally {
    await queue.close();
    await rm(stateDir, { recursive: true, force: true });
  }
}

test("chave da fila é a identidade estrita do evento", () => {
  assert.equal(
    ingestionEntryKey({ sessionId: "s", remoteJid: "j", externalMessageId: "m" }),
    "s|j|m",
  );
});

test("re-enfileirar a mesma identidade nunca duplica (Cenário 2 na fila)", async () => {
  await withQueue(async ({ queue }) => {
    const first = await queue.enqueue(entry());
    const second = await queue.enqueue(entry({ lastError: "http_502" }));
    const third = await queue.enqueue(
      entry({
        source: "history",
        lastError: "http_502",
        event: { ...entry().event, content: "conteúdo atualizado" },
      }),
    );
    assert.deepEqual([first.queued, second.duplicate, third.duplicate], [true, true, true]);
    assert.equal(queue.size(), 1);
    // O payload mais recente vence, sem criar segunda entrada.
    const [only] = queue.listReady();
    assert.equal(only.source, "history");
    assert.equal(only.event.content, "conteúdo atualizado");
    assert.equal(only.lastError, "http_502");
  });
});

test("identidades diferentes coexistem na fila", async () => {
  await withQueue(async ({ queue }) => {
    await queue.enqueue(entry());
    await queue.enqueue(entry({ externalMessageId: "MSG-2" }));
    await queue.enqueue(entry({ remoteJid: "120363999999999901@g.us" }));
    assert.equal(queue.size(), 3);
  });
});

test("a fila sobrevive a restart do processo (WAL em disco)", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "wa-ingest-"));
  try {
    const first = new DurableIngestionQueue({ stateDir, logger: silentLogger });
    await first.enqueue(entry());
    await first.close();

    // "Restart": nova instância lê o mesmo diretório.
    const second = new DurableIngestionQueue({ stateDir, logger: silentLogger });
    await second.load();
    assert.equal(second.size(), 1);
    const [only] = second.listReady();
    assert.equal(only.externalMessageId, "MSG-1");
    await second.close();

    const raw = await readFile(join(stateDir, "ingestion-wal.jsonl"), "utf8");
    assert.equal(raw.trim().split("\n").length, 1);
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("schedule aplica backoff e esgotamento vira dead letter com motivo", async () => {
  await withQueue(
    async ({ queue, discarded }) => {
      const key = ingestionEntryKey(entry());
      await queue.enqueue(entry());
      // Tentativas 1..maxAttempts-1 reagendam sem descartar.
      for (let attempt = 1; attempt < queue.maxAttempts; attempt += 1) {
        const scheduled = queue.schedule(key, { lastError: `http_500` });
        assert.equal(scheduled, true, `tentativa ${attempt} deve reagendar`);
        const [only] = [...queue.entries.values()];
        assert.equal(only.attempts, attempt);
        assert.ok(only.nextAttemptAt > Date.now(), "backoff deve adiar o próximo attempt");
      }
      // A última tentativa esgota e move para dead letter.
      const exhausted = queue.schedule(key, { lastError: "http_503" });
      assert.equal(exhausted, false);
      assert.equal(queue.size(), 0);
      assert.equal(discarded.length, 1);
      assert.equal(discarded[0].reason, "max_attempts_exceeded");
      assert.equal(discarded[0].externalMessageId, "MSG-1");
    },
    { maxAttempts: 3 },
  );
});

test("remove dispara onRecovered uma única vez por chave", async () => {
  await withQueue(async ({ queue, recovered }) => {
    const key = ingestionEntryKey(entry());
    await queue.enqueue(entry());
    assert.equal(queue.remove(key), true);
    assert.equal(queue.remove(key), false);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].externalMessageId, "MSG-1");
    assert.equal(queue.size(), 0);
  });
});

test("listReady respeita o backoff agendado", async () => {
  await withQueue(async ({ queue }) => {
    const key = ingestionEntryKey(entry());
    await queue.enqueue(entry());
    assert.equal(queue.listReady().length, 1);
    queue.schedule(key, {});
    assert.equal(queue.listReady().length, 0, "entrada em backoff não está pronta");
    // Avança o relógio injetado para vencimento do backoff.
    queue.now = () => Date.now() + 10 * 60 * 1000;
    assert.equal(queue.listReady().length, 1);
  });
});

test("linhas corrompidas no WAL são ignoradas com contagem explícita", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "wa-ingest-"));
  try {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      join(stateDir, "ingestion-wal.jsonl"),
      [
        '{"json":"quebrado',
        '{"key":"s|j|m","sessionId":"s","remoteJid":"j","externalMessageId":"m","event":{}}',
        '{"key":123}',
        "",
      ].join("\n"),
      "utf8",
    );
    const queue = new DurableIngestionQueue({ stateDir, logger: silentLogger });
    await queue.load();
    assert.equal(queue.size(), 1);
    assert.equal(queue.stats().corruptLinesSkipped, 2);
    await queue.close();
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});

test("overflow descarta com contagem em vez de crescer sem limite", async () => {
  await withQueue(
    async ({ queue }) => {
      for (let index = 0; index < 3; index += 1) {
        await queue.enqueue(entry({ externalMessageId: `MSG-${index}` }));
      }
      const overflow = await queue.enqueue(entry({ externalMessageId: "MSG-4" }));
      assert.equal(overflow.dropped, true);
      assert.equal(queue.size(), 3);
      assert.equal(queue.stats().droppedOverflow, 1);
    },
    { maxEntries: 3 },
  );
});

test("enqueue rejeita entradas inválidas", async () => {
  await withQueue(async ({ queue }) => {
    await assert.rejects(() => queue.enqueue({ ...entry(), sessionId: null }));
    await assert.rejects(() => queue.enqueue({ ...entry(), event: null }));
  });
});

test("reidratação do espelho do banco respeita a deduplicação da fila", async () => {
  await withQueue(async ({ queue }) => {
    await queue.enqueue(entry());
    const rows = [
      // Mesma identidade já na fila: não duplica.
      {
        session_id: entry().sessionId,
        remote_jid: entry().remoteJid,
        external_message_id: "MSG-1",
        source: "live",
        payload: entry().event,
        attempts: 2,
        last_error: "http_500",
      },
      // Identidade nova: entra.
      {
        session_id: entry().sessionId,
        remote_jid: "5547888888888@s.whatsapp.net",
        external_message_id: "MSG-9",
        source: "history",
        payload: { external_message_id: "MSG-9", direction: "inbound" },
        attempts: 0,
        last_error: null,
      },
      // Linha inválida não pode travar a reidratação.
      { session_id: null },
    ];
    const rehydrated = await rehydrateIngestionQueue(queue, {
      listPending: async () => rows,
      logger: silentLogger,
    });
    assert.equal(rehydrated, 1);
    assert.equal(queue.size(), 2);
  });
});

test("falha ao listar o espelho não derruba a reidratação", async () => {
  await withQueue(async ({ queue }) => {
    const rehydrated = await rehydrateIngestionQueue(queue, {
      listPending: async () => {
        throw new Error("supabase down");
      },
      logger: silentLogger,
    });
    assert.equal(rehydrated, 0);
  });
});

test("ingestionRetryDelayMs é exponencial, com teto e jitter limitado", () => {
  const neutral = () => 0.5;
  assert.equal(ingestionRetryDelayMs(1, neutral), 1_000);
  assert.equal(ingestionRetryDelayMs(2, neutral), 2_000);
  assert.equal(ingestionRetryDelayMs(50, neutral), 120_000);
  assert.equal(ingestionRetryDelayMs(1, () => 0), 800);
  assert.equal(ingestionRetryDelayMs(1, () => 1), 1_200);
});