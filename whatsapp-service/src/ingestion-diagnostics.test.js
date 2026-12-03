import test from "node:test";
import assert from "node:assert/strict";
import { mediaFailureDiagnostic, persistenceDiagnostic } from "./ingestion-diagnostics.js";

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
