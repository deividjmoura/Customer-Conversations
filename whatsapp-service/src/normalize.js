const MAX_CONTENT_LENGTH = 65_536;

function timestampToIso(value) {
  let seconds;
  if (typeof value === "number") seconds = value;
  else if (typeof value === "string" && /^\d+$/.test(value)) seconds = Number(value);
  else if (value && typeof value.toNumber === "function") seconds = value.toNumber();
  else if (value && typeof value === "object" && typeof value.low === "number") {
    const low = value.unsigned === true ? value.low >>> 0 : value.low;
    const high = typeof value.high === "number" ? value.high : 0;
    seconds = high > 0 ? high * 0x100000000 + (value.low >>> 0) : low;
  }
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Convert inbound direct-message pushName metadata into contact records.
 * Groups, broadcasts, outbound messages and non-phone JIDs are excluded.
 */
export function contactRecordsFromBaileysMessages(messages) {
  if (!Array.isArray(messages)) return [];
  const byJid = new Map();
  for (const message of messages) {
    const key = message?.key;
    if (!key || key.fromMe === true) continue;
    const jid = typeof key.remoteJid === "string" ? key.remoteJid : "";
    if (!jid.endsWith("@s.whatsapp.net") && !jid.endsWith("@lid")) continue;
    const displayName = normalizeBaileysContactName({
      name: message.pushName,
      verifiedName: message.verifiedBizName,
    });
    if (!displayName) continue;
    byJid.set(jid, { id: jid, name: displayName });
  }
  return [...byJid.values()];
}

export function normalizeBaileysContactName(contact) {
  if (!contact || typeof contact !== "object") return null;

  // "name" is the saved contact label when WhatsApp supplies it.
  // "verifiedName" and "notify" are fallbacks; notify is the remote
  // user's public WhatsApp display name, not the local phonebook label.
  for (const value of [contact.name, contact.displayName, contact.verifiedName, contact.notify]) {
    if (typeof value !== "string") continue;
    const name = value
      .replace(/[\u0000-\u001F\u007F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    if (!name) continue;
    // Never promote a phone number or a formatted phone number to a name.
    if (/^[+\d\s().:-]+$/.test(name)) continue;
    return name;
  }

  return null;
}

function extractPayload(message) {
  let node = message?.message;
  if (!node || typeof node !== "object") return null;

  // Unwrap common ephemeral/view-once containers without interpreting protocol
  // messages, reactions, edits or revocations as new customer messages.
  for (let i = 0; i < 4; i += 1) {
    const wrapped = node.ephemeralMessage?.message
      ?? node.viewOnceMessage?.message
      ?? node.viewOnceMessageV2?.message
      ?? node.documentWithCaptionMessage?.message;
    if (!wrapped) break;
    node = wrapped;
  }

  if (typeof node.conversation === "string") {
    return { type: "text", content: node.conversation, media: null, is_forwarded: false };
  }
  if (typeof node.extendedTextMessage?.text === "string") {
    const ctx = node.extendedTextMessage.contextInfo;
    return {
      type: "text",
      content: node.extendedTextMessage.text,
      media: null,
      is_forwarded: ctx?.isForwarded === true || Number(ctx?.forwardingScore ?? 0) > 0,
    };
  }

  const candidates = [
    ["imageMessage", "image"],
    // Native WhatsApp stickers are WebP media. Map them to the existing
    // image pipeline so the database enum, private storage and UI stay intact.
    ["stickerMessage", "image"],
    ["audioMessage", "audio"],
    ["videoMessage", "video"],
    ["documentMessage", "document"],
  ];
  for (const [key, type] of candidates) {
    const media = node[key];
    if (!media) continue;
    const filename = typeof media.fileName === "string" ? media.fileName.slice(0, 255) : null;
    const suppliedMimeType = typeof media.mimetype === "string" ? media.mimetype.slice(0, 160) : null;
    const isSticker = key === "stickerMessage";
    const isGif = (key === "videoMessage" && media.gifPlayback === true)
      || suppliedMimeType?.split(";")[0].trim().toLowerCase() === "image/gif"
      || /\.gif$/i.test(filename ?? "");
    // WhatsApp may wrap an animated GIF as documentMessage. Treat it as an
    // image attachment so it enters the media download queue and the chat can
    // render the original animation instead of an inert document card.
    // Stickers use the same image pipeline, retaining their WebP bytes.
    const normalizedType = isSticker || (type === "document" && isGif) ? "image" : type;
    const normalizedMimeType = suppliedMimeType?.split(";")[0].trim().toLowerCase();
    const mimeType = isSticker && (!normalizedMimeType || normalizedMimeType === "application/octet-stream")
      ? "image/webp"
      : isGif && (!normalizedMimeType || normalizedMimeType === "application/octet-stream")
        ? "image/gif"
        : suppliedMimeType;
    const normalizedFilename = filename ?? (isSticker ? "figurinha.webp" : null);
    const ctx = media.contextInfo;
    return {
      type: normalizedType,
      content: typeof media.caption === "string" ? media.caption : null,
      is_forwarded: ctx?.isForwarded === true || Number(ctx?.forwardingScore ?? 0) > 0,
      media: {
        mime_type: mimeType,
        filename: normalizedFilename,
        size_bytes: Number.isSafeInteger(Number(media.fileLength))
          ? Number(media.fileLength) : null,
        is_gif: isGif,
      },
    };
  }
  return null;
}

function phoneFromJid(jid) {
  if (typeof jid !== "string") return null;
  const match = /^([1-9][0-9]{7,14})(?::[0-9]+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(jid);
  return match ? `+${match[1]}` : null;
}

function classifyChat(key) {
  const remoteJid = typeof key?.remoteJid === "string" ? key.remoteJid.trim() : "";
  const remoteJidAlt = typeof key?.remoteJidAlt === "string" ? key.remoteJidAlt.trim() : "";
  if (remoteJid === "status@broadcast" || remoteJidAlt === "status@broadcast") return null;

  const candidates = [remoteJid, remoteJidAlt].filter(Boolean);
  const groupJid = candidates.find((jid) => jid.endsWith("@g.us"));
  if (groupJid) {
    const canonicalGroupJid = `${groupJid.split("@")[0].split(":")[0]}@g.us`;
    if (!/^[0-9-]+@g\.us$/.test(canonicalGroupJid)) return null;
    return { chat_jid: canonicalGroupJid, chat_type: "group", customer_phone: null };
  }

  const broadcastJid = candidates.find((jid) => jid.endsWith("@broadcast"));
  if (broadcastJid) {
    const canonicalBroadcastJid = `${broadcastJid.split("@")[0].split(":")[0]}@broadcast`;
    if (!/^[0-9-]+@broadcast$/.test(canonicalBroadcastJid)) return null;
    return { chat_jid: canonicalBroadcastJid, chat_type: "broadcast", customer_phone: null };
  }

  const phoneJid = candidates.find((jid) => phoneFromJid(jid));
  const customerPhone = phoneFromJid(phoneJid);
  if (!customerPhone) return null;
  return {
    chat_jid: `${customerPhone.slice(1)}@s.whatsapp.net`,
    chat_type: "direct",
    customer_phone: customerPhone,
  };
}

export function normalizeBaileysMessage(message) {
  const key = message?.key;
  if (!key || typeof key.id !== "string" || !key.id.trim()) return null;

  const chat = classifyChat(key);
  if (!chat) return null;
  const payload = extractPayload(message);
  if (!payload) return null;
  const sentAt = timestampToIso(message.messageTimestamp);
  if (!sentAt) return null;

  const content = typeof payload.content === "string"
    ? payload.content.replace(/\u0000/g, "").slice(0, MAX_CONTENT_LENGTH)
    : null;
  const isGroup = chat.chat_type === "group";
  const isBroadcast = chat.chat_type === "broadcast";
  const participantJid = [key.participantAlt, key.participant]
    .map((jid) => phoneFromJid(jid))
    .find(Boolean)?.slice(1).concat("@s.whatsapp.net")
    ?? (typeof key.participant === "string" && /^[0-9]+(?::[0-9]+)?@lid$/.test(key.participant) ? key.participant : null);
  const senderJid = isGroup || isBroadcast
    ? participantJid
    : (key.fromMe === true ? null : chat.chat_jid);
  const pushName =
    normalizeBaileysContactName({ name: message.pushName }) ??
    normalizeBaileysContactName({ name: message.verifiedBizName });
  const chatName = isGroup
    ? normalizeBaileysContactName({ name: message.chatName ?? message.groupMetadata?.subject }) ?? "Grupo do WhatsApp"
    : isBroadcast
      ? normalizeBaileysContactName({ name: message.broadcastName }) ?? "Lista de transmissão"
      : null;

  return {
    external_message_id: key.id,
    direction: key.fromMe === true ? "outbound" : "inbound",
    message_type: payload.type,
    content,
    chat_jid: chat.chat_jid,
    chat_type: chat.chat_type,
    chat_name: chatName,
    customer_phone: chat.customer_phone,
    customer_name: chat.chat_type === "direct" && key.fromMe !== true ? pushName : null,
    sender_jid: senderJid,
    sender_name: key.fromMe === true ? null : pushName,
    sent_at: sentAt,
    media_mime_type: payload.media?.mime_type ?? null,
    media_filename: payload.media?.filename ?? null,
    media_size_bytes: payload.media?.size_bytes ?? null,
    media_is_gif: payload.media?.is_gif === true,
    ...(payload.is_forwarded === true ? { is_forwarded: true } : {}),
  };
}

// A valid payload without a PN mapping must be retained, not silently dropped.
export function isRecoverableMessage(message) {
  return typeof message?.key?.id === "string" && Boolean(message.key.id.trim())
    && Boolean(timestampToIso(message.messageTimestamp)) && Boolean(extractPayload(message));
}
