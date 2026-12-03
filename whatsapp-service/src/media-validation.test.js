import test from "node:test";
import assert from "node:assert/strict";
import { validateOutboundMedia } from "./media-validation.js";

test("aceita PDF, JPEG (.jpg/.jpeg), Ogg e vídeo MP4 com assinatura válida", () => {
  const pdf = validateOutboundMedia({
    buffer: Buffer.from("%PDF-1.7\nobjeto"),
    mimeType: "application/pdf",
    filename: "../proposta comercial.pdf",
  });
  assert.equal(pdf.kind, "document");
  assert.equal(pdf.filename, ".._proposta comercial.pdf");

  const jpeg = validateOutboundMedia({
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    mimeType: "image/jpeg",
    filename: "foto.jpeg",
  });
  assert.equal(jpeg.kind, "image");
  assert.equal(jpeg.extension, "jpg");
  assert.equal(jpeg.filename, "foto.jpeg");

  const ogg = validateOutboundMedia({
    buffer: Buffer.from("OggS\x00\x02OpusHead"),
    mimeType: "audio/ogg; codecs=opus",
    filename: "voz.ogg",
  });
  assert.equal(ogg.kind, "audio");
  assert.equal(ogg.mimeType, "audio/ogg");

  const mp4 = validateOutboundMedia({
    buffer: Buffer.from("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00"),
    mimeType: "video/mp4",
    filename: "clipe.mp4",
  });
  assert.equal(mp4.kind, "video");
});

test("rejeita HTML/executável e assinatura binária divergente", () => {
  assert.throws(
    () =>
      validateOutboundMedia({
        buffer: Buffer.from("<html><script>alert(1)</script></html>"),
        mimeType: "text/html",
        filename: "pagina.html",
      }),
    /unsupported_media_type/,
  );

  assert.throws(
    () =>
      validateOutboundMedia({
        buffer: Buffer.from("MZ-fake-executable"),
        mimeType: "application/pdf",
        filename: "fatura.pdf",
      }),
    /media_mime_mismatch/,
  );

  assert.throws(
    () =>
      validateOutboundMedia({
        buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Buffer.from("qualquer.zip")]),
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename: "contrato.docx",
      }),
    /media_mime_mismatch/,
  );

  assert.throws(
    () =>
      validateOutboundMedia({
        buffer: Buffer.from("%PDF-1.7\nobjeto"),
        mimeType: "application/pdf",
        filename: "contrato.exe",
      }),
    /media_extension_mismatch/,
  );
});
