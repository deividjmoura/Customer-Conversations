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
    mediaFailureClass: "media_http_server_error",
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
    mediaFailureClass: "unclassified",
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


test("evento bruto sem normalização não é rotulado falsamente como ID externo inválido", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    null,
    Object.assign(new Error("mapping pending"), { code: "identity_mapping_pending" }),
    "history",
  );
  assert.equal(diagnostic.validationCode, "identity_mapping_pending");
  assert.equal(diagnostic.reason, "identity_mapping_pending");
  assert.equal(diagnostic.chatType, "unknown");
  assert.equal(diagnostic.messageType, "unknown");
  assert.notEqual(diagnostic.reason, "invalid_external_message_id");
});

test("falha sem evento normalizado não inventa erro de ID nem expõe dados", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    undefined,
    new Error("private message content must not be logged"),
    "live",
  );
  assert.equal(diagnostic.validationCode, "rpc_failure");
  assert.equal(diagnostic.reason, "event_not_normalized");
  assert.equal(JSON.stringify(diagnostic).includes("private message"), false);
});

test("ID externo realmente ausente em evento normalizado continua classificado como inválido", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    { external_message_id: "", direction: "inbound", message_type: "text", sent_at: new Date().toISOString(), source: "live", chat_type: "direct", chat_jid: "5547999999999@s.whatsapp.net", customer_phone: "+5547999999999" },
    Object.assign(new Error("invalid id"), { code: "invalid_external_message_id" }),
    "live",
  );
  assert.equal(diagnostic.validationCode, "invalid_external_message_id");
  assert.equal(diagnostic.reason, "invalid_external_message_id");
});


test("código genérico invalid_message preserva o motivo específico derivado do evento", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    { direction: "inbound", message_type: "text", external_message_id: "valid-id", sent_at: new Date().toISOString(), source: "live", chat_type: "direct", chat_jid: "5511999999999@s.whatsapp.net@s.whatsapp.net", customer_phone: "+5511999999999" },
    Object.assign(new Error("invalid message"), { code: "invalid_message" }),
    "live",
  );
  assert.equal(diagnostic.validationCode, "invalid_message");
  assert.equal(diagnostic.reason, "invalid_chat_jid");
});


test("diagnóstico marca WAL em quarentena sem expor conteúdo privado", () => {
  const diagnostic = persistenceDiagnostic(
    "connection-a",
    null,
    Object.assign(new Error("private message body"), {
      journalQuarantined: true,
      journalTerminalReason: "retry_exhausted",
    }),
    "history",
  );
  assert.equal(diagnostic.journalQuarantined, true);
  assert.equal(diagnostic.reason, "retry_exhausted");
  assert.equal(JSON.stringify(diagnostic).includes("private message"), false);
});


test("classifica erro de autenticação GCM sem registrar texto da exceção", () => {
  const result = mediaFailureDiagnostic(
    new Error("Unsupported state or unable to authenticate data"),
    "download",
    { message: { imageMessage: { mediaKey: Buffer.alloc(32) } } },
  );
  assert.equal(result.mediaFailureClass, "media_retry_decryption_failed");
  assert.equal(JSON.stringify(result).includes("Unsupported state"), false);
});

test("distingue falha CDN e falha de transporte sem registrar URL", () => {
  const cdn = mediaFailureDiagnostic(
    new Error("Failed to fetch stream from https://mmg.whatsapp.net/private-token"),
    "download",
  );
  assert.equal(cdn.mediaFailureClass, "media_cdn_fetch_failed");
  assert.equal(JSON.stringify(cdn).includes("private-token"), false);
  const transport = mediaFailureDiagnostic(new TypeError("terminated"), "download");
  assert.equal(transport.mediaFailureClass, "media_transport_failed");
});

test("classifica rejeição de reupload do dispositivo", () => {
  const result = mediaFailureDiagnostic(
    new Error("Media re-upload failed by device (NOT_FOUND)"),
    "download",
  );
  assert.equal(result.mediaFailureClass, "media_device_reupload_rejected");
  assert.equal(result.mediaRetryResult, "NOT_FOUND");
});
