const HARD_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const configuredMediaBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES);
const MAX_MEDIA_BYTES =
  Number.isSafeInteger(configuredMediaBytes) &&
  configuredMediaBytes > 0 &&
  configuredMediaBytes <= HARD_MAX_MEDIA_BYTES
    ? configuredMediaBytes
    : HARD_MAX_MEDIA_BYTES;

export const ALLOWED_MEDIA_TYPES = Object.freeze({
  "image/jpeg": { extension: "jpg", extensions: ["jpg", "jpeg"], kind: "image" },
  "image/png": { extension: "png", extensions: ["png"], kind: "image" },
  "image/webp": { extension: "webp", extensions: ["webp"], kind: "image" },
  "image/gif": { extension: "gif", extensions: ["gif"], kind: "image" },
  "image/heic": { extension: "heic", extensions: ["heic", "heif"], kind: "image" },
  "application/pdf": { extension: "pdf", extensions: ["pdf"], kind: "document" },
  "text/plain": { extension: "txt", extensions: ["txt"], kind: "document" },
  "text/csv": { extension: "csv", extensions: ["csv"], kind: "document" },
  "application/rtf": { extension: "rtf", extensions: ["rtf"], kind: "document" },
  "application/msword": { extension: "doc", extensions: ["doc"], kind: "document" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    extension: "docx",
    extensions: ["docx"],
    kind: "document",
  },
  "application/vnd.ms-excel": { extension: "xls", extensions: ["xls"], kind: "document" },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    extension: "xlsx",
    extensions: ["xlsx"],
    kind: "document",
  },
  "application/vnd.ms-powerpoint": { extension: "ppt", extensions: ["ppt"], kind: "document" },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    extension: "pptx",
    extensions: ["pptx"],
    kind: "document",
  },
  "audio/ogg": { extension: "ogg", extensions: ["ogg", "opus"], kind: "audio" },
  "audio/mpeg": { extension: "mp3", extensions: ["mp3"], kind: "audio" },
  "audio/mp4": { extension: "m4a", extensions: ["m4a", "mp4"], kind: "audio" },
  "audio/aac": { extension: "aac", extensions: ["aac"], kind: "audio" },
  "audio/webm": { extension: "webm", extensions: ["webm"], kind: "audio" },
  "video/mp4": { extension: "mp4", extensions: ["mp4"], kind: "video" },
  "video/3gpp": { extension: "3gp", extensions: ["3gp", "3gpp"], kind: "video" },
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
    case "image/jpeg":
      return starts(buffer, [0xff, 0xd8, 0xff]);
    case "image/png":
      return starts(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/gif":
      return (
        buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
        buffer.subarray(0, 6).toString("ascii") === "GIF89a"
      );
    case "image/webp":
      return (
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "image/heic":
      return (
        buffer.subarray(4, 8).toString("ascii") === "ftyp" &&
        ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(
          buffer.subarray(8, 12).toString("ascii"),
        )
      );
    case "application/pdf":
      return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case "application/rtf":
      return buffer.subarray(0, 5).toString("ascii") === "{\\rtf";
    case "application/msword":
    case "application/vnd.ms-excel":
    case "application/vnd.ms-powerpoint":
      return starts(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return (
        (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06])) &&
        buffer.toString("latin1").includes("word/document.xml")
      );
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return (
        (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06])) &&
        buffer.toString("latin1").includes("xl/workbook.xml")
      );
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return (
        (starts(buffer, [0x50, 0x4b, 0x03, 0x04]) || starts(buffer, [0x50, 0x4b, 0x05, 0x06])) &&
        buffer.toString("latin1").includes("ppt/presentation.xml")
      );
    case "text/plain":
    case "text/csv":
      return validText(buffer);
    case "audio/ogg":
      return buffer.subarray(0, 4).toString("ascii") === "OggS";
    case "audio/mpeg":
      return (
        buffer.subarray(0, 3).toString("ascii") === "ID3" ||
        (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
      );
    case "audio/mp4":
    case "video/mp4":
    case "video/3gpp":
      return buffer.subarray(4, 8).toString("ascii") === "ftyp";
    case "audio/webm":
      return starts(buffer, [0x1a, 0x45, 0xdf, 0xa3]);
    case "audio/aac":
      return buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xf6) === 0xf0;
    default:
      return false;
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
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .replace(/[\x00-\x1f\x7f]/g, "_")
    .trim()
    .slice(0, 180);
  const lowerName = safeName.toLowerCase();
  const validExt = type.extensions.some((ext) => lowerName.endsWith(`.${ext}`));
  if (!safeName || !validExt) {
    throw new Error("media_extension_mismatch");
  }
  return {
    mimeType: normalizedMime,
    extension: type.extension,
    kind: type.kind,
    filename: safeName,
    sizeBytes: buffer.length,
  };
}

export const MAX_OUTBOUND_MEDIA_BYTES = MAX_MEDIA_BYTES;
