import test from "node:test";
import assert from "node:assert/strict";
import { validateOutboundMedia } from "./media-validation.js";

test("accepts a PDF whose content matches its declared MIME and extension", () => {
  const result = validateOutboundMedia({
    buffer: Buffer.from("%PDF-1.7\\nvalid"),
    mimeType: "application/pdf",
    filename: "contrato.pdf",
  });
  assert.equal(result.kind, "document");
  assert.equal(result.extension, "pdf");
  assert.equal(result.sizeBytes, 14);
});

test("rejects MIME spoofing even when the filename extension looks valid", () => {
  assert.throws(
    () => validateOutboundMedia({
      buffer: Buffer.from("<html>not a PDF</html>"),
      mimeType: "application/pdf",
      filename: "contrato.pdf",
    }),
    { message: "media_mime_mismatch" },
  );
});

test("rejects a valid file with a mismatched extension", () => {
  assert.throws(
    () => validateOutboundMedia({
      buffer: Buffer.from("%PDF-1.7\\nvalid"),
      mimeType: "application/pdf",
      filename: "contrato.png",
    }),
    { message: "media_extension_mismatch" },
  );
});

test("rejects unsupported MIME types", () => {
  assert.throws(
    () => validateOutboundMedia({
      buffer: Buffer.from("x"),
      mimeType: "application/x-msdownload",
      filename: "programa.exe",
    }),
    { message: "unsupported_media_type" },
  );
});

test("rejects empty and oversized media", () => {
  assert.throws(
    () => validateOutboundMedia({ buffer: Buffer.alloc(0), mimeType: "application/pdf", filename: "x.pdf" }),
    { message: "invalid_media_size" },
  );
  assert.throws(
    () => validateOutboundMedia({ buffer: Buffer.alloc(25 * 1024 * 1024 + 1), mimeType: "application/pdf", filename: "x.pdf" }),
    { message: "invalid_media_size" },
  );
});

test("accepts Ogg audio and rejects an audio MIME mismatch", () => {
  const audio = Buffer.concat([Buffer.from("OggS"), Buffer.alloc(12)]);
  assert.equal(validateOutboundMedia({ buffer: audio, mimeType: "audio/ogg", filename: "voice.ogg" }).kind, "audio");
  assert.throws(
    () => validateOutboundMedia({ buffer: Buffer.from("OggS"), mimeType: "audio/mpeg", filename: "voice.mp3" }),
    { message: "media_mime_mismatch" },
  );
});

test("sanitizes path separators and control characters in filenames", () => {
  const result = validateOutboundMedia({
    buffer: Buffer.from("%PDF-1.7\\nvalid"),
    mimeType: "application/pdf",
    filename: "../contrato.pdf",
  });
  assert.equal(result.filename.includes("/"), false);
});

test("accepts WebM browser recordings for Ogg/Opus transcoding", () => {
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x01]);
  const result = validateOutboundMedia({ buffer: webm, mimeType: "audio/webm", filename: "gravacao.webm" });
  assert.equal(result.kind, "audio");
  assert.equal(result.extension, "webm");
});

test("rejects a ZIP renamed as an Office document without the expected internal entry", () => {
  assert.throws(
    () => validateOutboundMedia({
      buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Buffer.from("not-an-office-file")]),
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: "contrato.docx",
    }),
    { message: "media_mime_mismatch" },
  );
});
