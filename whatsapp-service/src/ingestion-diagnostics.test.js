import test from "node:test";
import assert from "node:assert/strict";
import { createDiagnosticRateLimiter, mediaFailureDiagnostic, persistenceDiagnostic } from "./ingestion-diagnostics.js";

test("diagnóstico de mídia expõe apenas estágio, nome/código allowlisted e status", () => {
  const cause = Object.assign(new Error("private URL https://wa.example/media?token=secret"), {
    code: "ECONNRESET",
  });
  const error = Object.assign(new TypeError("message text and media key must stay hidden", { cause }), {
    status: 502,
  });
  const result = mediaFailureDiagnostic(error, "download");
  assert.deepEqual(result, {
    mediaStage: "download",
    mediaErrorName: "TypeError",
    mediaErrorCode: "ECONNRESET",
    mediaHttpStatus: 502,
    mediaRetryResult: null,
    mediaKeyKind: "missing",
    mediaKeyLength: null,
  });
  assert.equal(JSON.stringify(result).includes("secret"), false);
  assert.equal(JSON.stringify(result).includes("wa.example"), false);
});

test("diagnóstico não aceita códigos arbitrários nem imprime mensagem de exceção", () => {
  const error = Object.assign(new Error("phone +5511999999999"), {
    code: "CUSTOM_SECRET_VALUE",
  });
  const result = mediaFailureDiagnostic(error, "upload");
  assert.deepEqual(result, {
    mediaStage: "upload",
    mediaErrorName: "Error",
    mediaErrorCode: "unclassified",
    mediaHttpStatus: null,
    mediaRetryResult: null,
    mediaKeyKind: "missing",
    mediaKeyLength: null,
  });
  assert.equal(JSON.stringify(result).includes("5511999999999"), false);
});

test("falha de download de mídia é classificada como retry isolado do journal", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    { direction: "inbound", message_type: "image", chat_type: "group", chat_jid: "private@g.us" },
    { code: "media_download_failed", reason: "media_download_failed" },
    "history",
  );
  assert.equal(diagnostic.validationCode, "media_download_failed");
  assert.equal(diagnostic.reason, "media_download_failed");
  assert.equal(JSON.stringify(diagnostic).includes("private@g.us"), false);
});


test("diagnostic limiter allows the first event and suppresses duplicates in the window", () => {
  let now = 1_000;
  const limit = createDiagnosticRateLimiter({ intervalMs: 60_000, now: () => now });
  assert.deepEqual(limit("connection-a:media:403"), { allowed: true, suppressed: 0 });
  assert.deepEqual(limit("connection-a:media:403"), { allowed: false, suppressed: 1 });
  assert.deepEqual(limit("connection-a:media:403"), { allowed: false, suppressed: 2 });
  assert.deepEqual(limit("connection-a:media:404"), { allowed: true, suppressed: 0 });
  now += 60_000;
  assert.deepEqual(limit("connection-a:media:403"), { allowed: true, suppressed: 2 });
});

test("diagnostic limiter bounds retained keys", () => {
  const limit = createDiagnosticRateLimiter({ maxKeys: 2, now: () => 1_000 });
  assert.equal(limit("a").allowed, true);
  assert.equal(limit("b").allowed, true);
  assert.equal(limit("c").allowed, true);
  assert.equal(limit("c").allowed, false);
});


test("diagnóstico identifica resultado de retry e formato da mediaKey sem revelar bytes", () => {
  const mediaKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
  const error = Object.assign(new Error("Media re-upload failed by device (DECRYPTION_ERROR)"), {
    output: { statusCode: 412 },
  });
  const message = {
    message: {
      ephemeralMessage: {
        message: { imageMessage: { mediaKey } },
      },
    },
  };
  const result = mediaFailureDiagnostic(error, "download", message);
  assert.equal(result.mediaHttpStatus, 412);
  assert.equal(result.mediaRetryResult, "DECRYPTION_ERROR");
  assert.equal(result.mediaKeyKind, "buffer");
  assert.equal(result.mediaKeyLength, 32);
  assert.equal(JSON.stringify(result).includes(mediaKey.toString("hex")), false);
});

test("diagnóstico reconhece mediaKey Uint8Array e objeto numérico legado sem expor conteúdo", () => {
  const bytes = new Uint8Array(32);
  const typed = mediaFailureDiagnostic(new Error("failure"), "download", {
    message: { imageMessage: { mediaKey: bytes } },
  });
  assert.equal(typed.mediaKeyKind, "uint8array");
  assert.equal(typed.mediaKeyLength, 32);
  const legacy = mediaFailureDiagnostic(new Error("failure"), "download", {
    message: { imageMessage: { mediaKey: Object.fromEntries(Array.from({ length: 32 }, (_, i) => [String(i), i])) } },
  });
  assert.equal(legacy.mediaKeyKind, "numeric-object");
  assert.equal(legacy.mediaKeyLength, 32);
});

test("diagnóstico encontra mediaKey em wrappers V2Extension e deviceSentMessage", () => {
  for (const wrapper of ["viewOnceMessageV2Extension", "deviceSentMessage"]) {
    const result = mediaFailureDiagnostic(new Error("failure"), "download", {
      message: { [wrapper]: { message: { imageMessage: { mediaKey: Buffer.alloc(32) } } } },
    });
    assert.equal(result.mediaKeyKind, "buffer");
    assert.equal(result.mediaKeyLength, 32);
  }
});

test("diagnóstico percorre wrappers Baileys profundamente aninhados", () => {
  const message = {
    message: {
      ephemeralMessage: { message: {
        viewOnceMessage: { message: {
          viewOnceMessageV2: { message: {
            viewOnceMessageV2Extension: { message: {
              deviceSentMessage: { message: { imageMessage: { mediaKey: Buffer.alloc(32) } } },
            } },
          } },
        } },
      } },
    },
  };
  const result = mediaFailureDiagnostic(new Error("failure"), "download", message);
  assert.equal(result.mediaKeyKind, "buffer");
  assert.equal(result.mediaKeyLength, 32);
});
