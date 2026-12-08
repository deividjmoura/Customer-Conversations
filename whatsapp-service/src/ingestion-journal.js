// Durable encrypted WAL on the same persistent volume, OUTSIDE auth/session
// reset paths (reserved subdirectories). Only confirmed DB writes remove
// records. Never re-sends to WA.
import { mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";

const MAX_MEDIA_FAILURES_PER_FLUSH = 10;
const MAX_AUTOMATIC_ATTEMPTS = 100;

function isSerializedMediaKey(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 32) return false;
  for (let index = 0; index < 32; index += 1) {
    const byte = value[String(index)];
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) return false;
  }
  return true;
}

export function decodeMediaKeyBase64(value) {
  if (typeof value !== "string") return null;
  let normalized;
  if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    normalized = value;
  } else if (/^[A-Za-z0-9_-]{43}$/.test(value)) {
    normalized = value.replace(/-/g, "+").replace(/_/g, "/") + "=";
  } else {
    return null;
  }
  const bytes = Buffer.from(normalized, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== normalized) return null;
  if (value.length === 43) {
    const base64Url = bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    if (base64Url !== value) return null;
  } else if (normalized !== value) {
    return null;
  }
  return bytes;
}

export function journalId(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
export class IngestionJournal {
  constructor({ directory, process, now = Date.now, onFailure = () => {}, managed = () => true }) {
    this.directory = directory;
    this.process = process;
    this.now = now;
    this.onFailure = onFailure;
    this.managed = managed;
    this.locks = new Map();
    this.metaIndex = new Map();
    this.pending = 0;
    this.recovered = 0;
    this.unreadable = 0;
    this.healthy = true;
  }
  recordMeta(record) {
    const type = record?.payload?.event?.message_type;
    const isMedia = Boolean(record?.payload?.media)
      || ["image", "audio", "video", "document"].includes(type);
    return {
      connectionId: record?.payload?.connectionId ?? null,
      isMedia,
      nextAttempt: record?.nextAttempt ?? 0,
      quarantined: record?.quarantined === true,
      unreadable: false,
    };
  }
  async init() {
    if (!this.ready) this.ready = this.initialize().catch((error) => { this.healthy = false; throw error; });
    return this.ready;
  }
  async initialize() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const files = await readdir(this.directory);
    const path = join(this.directory, ".key");
    if (!files.includes(".key") && files.some((file) => file.endsWith(".wal"))) {
      this.healthy = false;
      throw new Error("journal_key_missing"); // Never replace a lost key.
    }
    try {
      const file = await open(path, "wx", 0o600);
      try { await file.writeFile(randomBytes(32)); await file.sync(); } finally { await file.close(); }
      await this.syncDirectory();
    } catch (error) { if (error.code !== "EEXIST") throw error; }
    this.key = await readFile(path);
    if (this.key.length !== 32) throw new Error("journal_key_invalid");
    const walFiles = (await readdir(this.directory)).filter((file) => /^[a-f0-9]{64}\.wal$/.test(file));
    this.pending = walFiles.length;
    this.metaIndex.clear();
    for (const file of walFiles) {
      const id = file.slice(0, -4);
      try {
        const record = await this.read(id, { silent: true });
        if (record) this.metaIndex.set(id, this.recordMeta(record));
      } catch {
        this.metaIndex.set(id, { connectionId: null, isMedia: false, nextAttempt: 0, unreadable: true });
      }
    }
  }
  path(id) {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("invalid_journal_id");
    return join(this.directory, `${id}.wal`);
  }
  async read(id, { silent = false } = {}) {
    try {
      const bytes = await readFile(this.path(id));
      const decipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString(), (key, value) => {
        if (value?.type === "BufferBase64" && typeof value.data === "string") return Buffer.from(value.data, "base64");
        if (value?.type === "Buffer" && Array.isArray(value.data)) return Buffer.from(value.data);
        // Older WAL records may contain a Uint8Array serialized as numeric object
        // properties or a base64 string. Only the mediaKey field is eligible.
        if (key === "mediaKey" && isSerializedMediaKey(value)) return Buffer.from(
          Array.from({ length: 32 }, (_, index) => value[String(index)]),
        );
        if (key === "mediaKey" && typeof value === "string") {
          const bytes = decodeMediaKeyBase64(value);
          if (bytes) return bytes;
        }
        return value;
      });
    } catch (error) {
      if (error.code === "ENOENT") return null;
      // A scan (e.g. GC) must not flip health; an operational read must.
      if (!silent) { this.healthy = false; this.unreadable += 1; }
      throw error;
    }
  }
  async write(id, record) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(record, (key, value) => {
      if (value?.type === "Buffer" && Array.isArray(value.data)) {
        return { type: "BufferBase64", data: Buffer.from(value.data).toString("base64") };
      }
      if (value instanceof Uint8Array) {
        return { type: "BufferBase64", data: Buffer.from(value).toString("base64") };
      }
      if (key === "mediaKey" && typeof value === "string") {
        const bytes = decodeMediaKeyBase64(value);
        if (bytes) return { type: "BufferBase64", data: bytes.toString("base64") };
      }
      return value;
    })), cipher.final()]);
    const bytes = Buffer.concat([iv, cipher.getAuthTag(), body]);
    const temporary = `${this.path(id)}.${randomBytes(6).toString("hex")}.tmp`;
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    await rename(temporary, this.path(id));
    await this.syncDirectory();
    if (record && typeof record === "object" && "payload" in record) {
      this.metaIndex.set(id, this.recordMeta(record));
    }
  }
  async syncDirectory() {
    const directory = await open(this.directory, "r");
    try { await directory.sync(); } finally { await directory.close(); }
  }
  async locked(id, operation) {
    const before = this.locks.get(id) ?? Promise.resolve();
    const task = before.catch(() => {}).then(operation);
    this.locks.set(id, task);
    try { return await task; } finally { if (this.locks.get(id) === task) this.locks.delete(id); }
  }
  async stage(id, payload) {
    await this.init();
    return this.locked(id, async () => {
      const existing = await this.read(id);
      if (existing) {
        // An upsert echo can be staged before the authoritative outbound
        // callback. Upgrade its record with bytes/claim completion; never let
        // an echo erase recovery data needed to finish an already-sent request.
        if (payload.origin === "outbound" || payload.completion || payload.media?.buffer) {
          await this.write(id, { ...existing, payload: { ...existing.payload, ...payload, raw: payload.raw } });
        }
        return;
      }
      await this.write(id, { version: 1, payload, attempts: 0, nextAttempt: 0 });
      this.pending += 1;
    });
  }
  async attempt(id) {
    await this.init();
    return this.locked(id, async () => {
      const record = await this.read(id);
      // A duplicate live/history event must not bypass quarantine. Only the
      // explicit requeueQuarantined operation may make this WAL eligible again.
      if (record?.quarantined) return;
      if (record) return this.deliver(id, record);
    });
  }
  async submit(id, payload) {
    await this.stage(id, payload);
    return this.attempt(id);
  }
  async deliver(id, record) {
    try {
      const result = await this.process(record.payload);
      await unlink(this.path(id));
      await this.syncDirectory();
      this.metaIndex.delete(id);
      this.pending = Math.max(0, this.pending - 1);
      if (record.attempts) this.recovered += 1;
      return result;
    } catch (error) {
      record.attempts += 1;
      const terminalCodes = new Set([
        "invalid_message",
        "invalid_external_message_id",
        "invalid_direction",
        "invalid_message_type",
        "invalid_sent_at",
        "invalid_source",
        "invalid_chat_type",
        "invalid_chat_jid",
        "invalid_customer_phone",
        "invalid_sender_jid",
        "unsupported_media_type",
        "not_authorized",
        "connection_not_found_or_invalid",
        "ingestion_origin_unverified",
        "normalization_failed",
      ]);
      const permanentClientError = Number.isInteger(error?.status)
        && error.status >= 400
        && error.status < 500
        && ![408, 409, 425, 429].includes(error.status);
      const retryExhausted = record.attempts >= MAX_AUTOMATIC_ATTEMPTS;
      const terminalReason = terminalCodes.has(error?.code)
        ? error.code
        : permanentClientError
          ? `http_${error.status}`
          : retryExhausted
            ? "retry_exhausted"
            : null;
      if (terminalReason) {
        // Keep the encrypted WAL for manual review/replay, but stop retrying
        // deterministic failures and exhausted retries on every flush cycle.
        record.quarantined = true;
        record.terminalReason = terminalReason;
        record.quarantinedAt = new Date(this.now()).toISOString();
        record.nextAttempt = Number.MAX_SAFE_INTEGER;
      } else {
        record.nextAttempt = this.now() + Math.min(300_000, 1000 * 2 ** Math.min(record.attempts, 9));
      }
      await this.write(id, record);
      this.metaIndex.set(id, this.recordMeta(record));
      const reportedError = terminalReason
        ? Object.assign(error instanceof Error ? error : new Error("journal_record_quarantined"), {
            journalQuarantined: true,
            journalTerminalReason: terminalReason,
          })
        : error;
      this.onFailure(record.payload, reportedError);
      throw error;
    }
  }
  async flush() {
    if (this.flushing) return this.flushing;
    this.flushing = this.flushOnce().finally(() => { this.flushing = null; });
    return this.flushing;
  }
  /**
   * Remove records accepted by `predicate`. Used to bound disk growth of
   * receipts whose outcome is already authoritative elsewhere (e.g. an outbound
   * send whose DB row is durable). Unreadable/corrupt records are left for
   * investigation and do NOT flip health (silent scan).
   */
  async prune(predicate) {
    await this.init();
    let removed = 0;
    for (const file of (await readdir(this.directory)).filter((file) => /^[a-f0-9]{64}\.wal$/.test(file))) {
      const id = file.slice(0, -4);
      let record;
      try { record = await this.read(id, { silent: true }); } catch { continue; }
      if (!record || !predicate(record)) continue;
      await this.locked(id, async () => {
        try {
          await unlink(this.path(id));
          await this.syncDirectory();
          this.metaIndex.delete(id);
          removed += 1;
          this.pending = Math.max(0, this.pending - 1);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      });
    }
    return removed;
  }
  /**
   * Remove arquivos temporários (`<id>.wal.<hex>.tmp`) de gravações
   * interrompidas SOMENTE quando o conteúdo decifra e o predicado prova o
   * dono. Temporários ilegíveis/incompletos não têm dono comprovável e são
   * mantidos (contados em `unattributed`).
   */
  async pruneTemporary(predicate) {
    await this.init();
    let removed = 0;
    let unattributed = 0;
    for (const file of (await readdir(this.directory)).filter((name) => /^[a-f0-9]{64}\.wal\.[a-f0-9]+\.tmp$/.test(name))) {
      const record = await this.readFileRecord(join(this.directory, file));
      if (record === undefined) { unattributed += 1; continue; }
      if (!record || !predicate(record)) continue;
      try {
        await unlink(join(this.directory, file));
        removed += 1;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (removed > 0) await this.syncDirectory();
    return { removed, unattributed };
  }
  /** Decifra um arquivo arbitrário do diretório; `undefined` quando ilegível. */
  async readFileRecord(path) {
    try {
      const bytes = await readFile(path);
      const decipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
    } catch (error) {
      if (error.code === "ENOENT") return null;
      return undefined;
    }
  }
  /**
   * Verificação sem efeitos colaterais: quantos registros (WAL e temporários
   * legíveis) satisfazem o predicado. Usado para provar que uma conexão não
   * deixou nada para trás.
   */
  async countMatching(predicate) {
    await this.init();
    let matching = 0;
    let unreadable = 0;
    for (const file of await readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.wal(\.[a-f0-9]+\.tmp)?$/.test(file)) continue;
      const record = await this.readFileRecord(join(this.directory, file));
      if (record === undefined) { unreadable += 1; continue; }
      if (record && predicate(record)) matching += 1;
    }
    return { matching, unreadable };
  }
  async flushOnce() {
    await this.init();
    let attempts = 0;
    let mediaFailures = 0;
    let unavailable = false;
    const files = (await readdir(this.directory))
      .filter((file) => /^[a-f0-9]{64}\.wal$/.test(file))
      .sort();
    const candidates = [];

    // Consult in-memory metadata index first so non-ready WAL items are skipped
    // without AES-256-GCM disk reads every 5s. Externally created or corrupt
    // WAL files are still discovered via readdir and handled identically.
    const nowTs = this.now();
    const seenOnDisk = new Set();
    for (const file of files) {
      const id = file.slice(0, -4);
      seenOnDisk.add(id);
      let meta = this.metaIndex.get(id);
      if (!meta) {
        try {
          const record = await this.read(id, { silent: true });
          if (!record) continue;
          meta = this.recordMeta(record);
          this.metaIndex.set(id, meta);
        } catch {
          meta = { connectionId: null, isMedia: false, nextAttempt: 0, unreadable: true };
          this.metaIndex.set(id, meta);
        }
      }
      if (meta.unreadable) {
        candidates.push({ id, isMedia: false, nextAttempt: 0 });
        continue;
      }
      if (!this.managed(meta.connectionId) || meta.quarantined || meta.nextAttempt > nowTs) continue;
      candidates.push({ id, isMedia: meta.isMedia, nextAttempt: meta.nextAttempt });
    }
    for (const indexedId of [...this.metaIndex.keys()]) {
      if (!seenOnDisk.has(indexedId)) this.metaIndex.delete(indexedId);
    }

    candidates.sort((a, b) =>
      Number(a.isMedia) - Number(b.isMedia)
      || a.nextAttempt - b.nextAttempt
      || a.id.localeCompare(b.id),
    );

    for (const candidate of candidates) {
      if (attempts >= 100 || unavailable || mediaFailures >= MAX_MEDIA_FAILURES_PER_FLUSH) break;
      await this.locked(candidate.id, async () => {
        let record;
        try { record = await this.read(candidate.id); } catch {
          this.healthy = false;
          this.onFailure({}, Object.assign(new Error("journal_unreadable"), { code: "journal_unreadable" }));
          return; // Preserve corrupt/encryption-key-mismatched records for investigation.
        }
        if (!record || record.quarantined || !this.managed(record.payload.connectionId) || record.nextAttempt > this.now()) return;
        attempts += 1;
        await this.deliver(candidate.id, record).catch((error) => {
          // A media download failure is isolated to its own WAL item. Preserve
          // it with exponential backoff, but continue unrelated messages.
          if (error.code === "media_download_failed") {
            mediaFailures += 1;
            return;
          }
          // Circuit-break on genuine infrastructure outages.
          unavailable = error.code !== "identity_mapping_pending"
            && (error.status == null || error.status === 429 || error.status >= 500);
        });
      });
    }
  }
  async requeueQuarantined({ connectionId, reason, limit = 25 } = {}) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw Object.assign(new Error("invalid_requeue_limit"), { code: "invalid_requeue_limit" });
    }
    await this.init();
    let requeued = 0;
    const files = (await readdir(this.directory))
      .filter((file) => /^[a-f0-9]{64}\.wal$/.test(file))
      .sort();
    for (const file of files) {
      if (requeued >= limit) break;
      const id = file.slice(0, -4);
      await this.locked(id, async () => {
        let record;
        try { record = await this.read(id, { silent: true }); } catch { return; }
        if (!record?.quarantined) return;
        if (connectionId && record.payload?.connectionId !== connectionId) return;
        if (reason && record.terminalReason !== reason) return;
        delete record.quarantined;
        delete record.terminalReason;
        delete record.quarantinedAt;
        record.attempts = 0;
        record.nextAttempt = 0;
        await this.write(id, record);
        this.metaIndex.set(id, this.recordMeta(record));
        requeued += 1;
      });
    }
    return requeued;
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush().catch(() => { this.healthy = false; }), 5000);
    this.timer.unref();
  }
  async stop() {
    clearInterval(this.timer);
    this.timer = null;
    await this.flushing;
    await Promise.allSettled([...this.locks.values()]);
  }
}
