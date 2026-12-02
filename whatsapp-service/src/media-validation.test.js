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
