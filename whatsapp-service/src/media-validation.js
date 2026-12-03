const HARD_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const configuredMediaBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES);
const MAX_MEDIA_BYTES = Number.isSafeInteger(configuredMediaBytes) && configuredMediaBytes > 0 && configuredMediaBytes <= HARD_MAX_MEDIA_BYTES
  ? configuredMediaBytes
  : HARD_MAX_MEDIA_BYTES;

export const ALLOWED_MEDIA_TYPES = Object.freeze({
  "image/jpeg": { extension: "jpg", kind: "image" },
  "image/png": { extension: "png", kind: "image" },
  "image/webp": { extension: "webp", kind: "image" },
  "image/gif": { extension: "gif", kind: "image" },
  "application/pdf": { extension: "pdf", kind: "document" },
  "text/plain": { extension: "txt", kind: "document" },
  "text/csv": { extension: "csv", kind: "document" },
  "application/rtf": { extension: "rtf", kind: "document" },
  "application/msword": { extension: "doc", kind: "document" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { extension: "docx", kind: "document" },
  "application/vnd.ms-excel": { extension: "xls", kind: "document" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { extension: "xlsx", kind: "document" },
  "application/vnd.ms-powerpoint": { extension: "ppt", kind: "document" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { extension: "pptx", kind: "document" },
  "audio/ogg": { extension: "ogg", kind: "audio" },
  "audio/mpeg": { extension: "mp3", kind: "audio" },
  "audio/mp4": { extension: "m4a", kind: "audio" },
  "audio/aac": { extension: "aac", kind: "audio" },
  "audio/webm": { extension: "webm", kind: "audio" },
});

const starts = (buffer, bytes) =>
  buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte);

function validText(buffer) {
  if (buffer.length > 2 * 1024 * 1024) return false;
  const text = buffer.toString("utf8");
  if (text.includes("\u0000") || text.includes("\ufffd")) return false;
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text);
}

function hasValidSignature(buffer, mimeType) {
  switch (mimeType) {
    case "image/jpeg": return starts(buffer, [0xff, 0xd8, 0xff]);
    case "image/png": return starts(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/gif": return buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a";
    case "image/webp": return buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
    case "application/pdf": return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case "application/rtf": return buffer.subarray(0, 5).toString("ascii") === "{\\rtf";
    case "application/msword":
    case "application/vnd.ms-excel":
    case "application/vnd.ms-powerpoint":
      return starts(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06]))
        && buffer.toString("latin1").includes("word/document.xml");
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06]))
        && buffer.toString("latin1").includes("xl/workbook.xml");
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06]))
        && buffer.toString("latin1").includes("ppt/presentation.xml");
    case "text/plain":
    case "text/csv":
      return validText(buffer);
    case "audio/ogg": return buffer.subarray(0, 4).toString("ascii") === "OggS";
    case "audio/mpeg": return buffer.subarray(0, 3).toString("ascii") === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
    case "audio/mp4":
      return buffer.subarray(4, 8).toString("ascii") === "ftyp";
    case "audio/webm": return starts(buffer, [0x1a, 0x45, 0xdf, 0xa3]);
    case "audio/aac":
      return buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0;
    default: return false;
  }
}

export function validateOutboundMedia({ buffer, mimeType, filename }) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_MEDIA_BYTES) {
    throw new Error("invalid_media_size");
  }
  const normalizedMime = String(mimeType ?? "").split(";")[0].trim().toLowerCase();
  const type = ALLOWED_MEDIA_TYPES[normalizedMime];
  if (!type) throw new Error("unsupported_media_type");
  if (!hasValidSignature(buffer, normalizedMime)) throw new Error("media_mime_mismatch");

  const safeName = String(filename ?? `anexo.${type.extension}`)
    .replaceAll("/", "_").replaceAll("\\", "_").replace(/[\x00-\x1f\x7f]/g, "_")
    .trim()
    .slice(0, 180);
  if (!safeName || !safeName.toLowerCase().endsWith(`.${type.extension}`)) {
    throw new Error("media_extension_mismatch");
  }
  return { mimeType: normalizedMime, extension: type.extension, kind: type.kind, filename: safeName, sizeBytes: buffer.length };
}

export const MAX_OUTBOUND_MEDIA_BYTES = MAX_MEDIA_BYTES;
