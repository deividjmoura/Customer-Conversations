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

function unwrapMessageNode(rawNode) {
  let node = rawNode;
  if (!node || typeof node !== "object") return null;

  // Unwrap ephemeral, view-once (image/video/audio), caption, and multi-device
  // sent containers without misinterpreting protocol control messages as text.
  for (let i = 0; i < 6; i += 1) {
    const wrapped = node.ephemeralMessage?.message
      ?? node.viewOnceMessage?.message
      ?? node.viewOnceMessageV2?.message
      ?? node.viewOnceMessageV2Extension?.message
      ?? node.documentWithCaptionMessage?.message
      ?? node.deviceSentMessage?.message;
    if (!wrapped || typeof wrapped !== "object") break;
    node = wrapped;
  }
  return node;
}

function extractTextFromEditedNode(editedNode) {
  const node = unwrapMessageNode(editedNode);
  if (!node) return null;
  if (typeof node.conversation === "string") return node.conversation;
  if (typeof node.extendedTextMessage?.text === "string") return node.extendedTextMessage.text;
  for (const key of ["imageMessage", "videoMessage", "documentMessage"]) {
    if (typeof node[key]?.caption === "string") return node[key].caption;
  }
  return null;
}

function extractPayload(message) {
  const node = unwrapMessageNode(message?.message);
  if (!node || typeof node !== "object") return null;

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
    && Boolean(timestampToIso(message.messageTimestamp))
    && Boolean(extractPayload(message) || extractBaileysMessageMutation(message));
}

const IGNORABLE_PROTOCOL_TYPES = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15, 16, 17,
  "EPHEMERAL_SETTING",
  "EPHEMERAL_SYNC_RESPONSE",
  "HISTORY_SYNC_NOTIFICATION",
  "APP_STATE_SYNC_KEY_SHARE",
  "APP_STATE_SYNC_KEY_REQUEST",
  "MSG_FANOUT_BACKFILL_REQUEST",
  "INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC",
  "APP_STATE_FATAL_EXCEPTION_NOTIFICATION",
  "SHARE_PHONE_NUMBER",
  "MESSAGE_HISTORY_BUNDLE",
  "PEER_DATA_OPERATION_REQUEST_MESSAGE",
  "PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE",
  "REQUEST_WELCOME_MESSAGE",
]);

export function isIgnorableProtocolMessage(message) {
  const node = unwrapMessageNode(message?.message);
  if (!node) return Boolean(message?.messageStubType);
  if (node.senderKeyDistributionMessage && Object.keys(node).length === 1) return true;
  const protoType = node.protocolMessage?.type;
  if (protoType !== undefined && IGNORABLE_PROTOCOL_TYPES.has(protoType)) return true;
  return false;
}

/**
 * Extracts non-destructive message mutations (revoke, edit, reaction) from
 * Baileys protocol/reaction payloads while keeping chat_jid isolation.
 */
export function extractBaileysMessageMutation(message) {
  const outerKey = message?.key;
  if (!outerKey || typeof outerKey !== "object") return null;
  const node = unwrapMessageNode(message?.message);
  if (!node) return null;

  const occurredAt =
    timestampToIso(
      node.protocolMessage?.timestampMs
        ? Math.floor(Number(node.protocolMessage.timestampMs) / 1000)
        : node.reactionMessage?.senderTimestampMs
          ? Math.floor(Number(node.reactionMessage.senderTimestampMs) / 1000)
          : message?.messageTimestamp,
    ) ?? new Date().toISOString();

  // 1. Reaction message (add or remove emoji)
  if (node.reactionMessage && typeof node.reactionMessage === "object") {
    const targetKey = node.reactionMessage.key;
    const targetId = typeof targetKey?.id === "string" ? targetKey.id.trim() : "";
    const chat = classifyChat(outerKey) ?? classifyChat(targetKey);
    if (!targetId || !chat) return null;
    const participantPhone = [outerKey.participantAlt, outerKey.participant]
      .map((jid) => phoneFromJid(jid))
      .find(Boolean);
    const actorKey = outerKey.fromMe === true
      ? "me"
      : participantPhone
        ? `${participantPhone.slice(1)}@s.whatsapp.net`
        : chat.chat_type === "direct"
          ? chat.chat_jid
          : (typeof outerKey.participant === "string" && outerKey.participant.trim()
              ? outerKey.participant.trim().slice(0, 160)
              : null);
    if (!actorKey) return null;
    const rawEmoji = typeof node.reactionMessage.text === "string"
      ? node.reactionMessage.text.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 32)
      : "";
    return {
      mutation_type: "reaction",
      chat_jid: chat.chat_jid,
      target_external_message_id: targetId,
      actor_key: actorKey,
      emoji: rawEmoji,
      occurred_at: occurredAt,
    };
  }

  // 2. Protocol message (REVOKE = 0, MESSAGE_EDIT = 14) or editedMessage wrapper
  const proto = node.protocolMessage
    ?? unwrapMessageNode(node.editedMessage?.message)?.protocolMessage;
  if (!proto || typeof proto !== "object") return null;

  const targetKey = proto.key;
  const targetId = typeof targetKey?.id === "string" ? targetKey.id.trim() : "";
  const chat = classifyChat(outerKey) ?? classifyChat(targetKey);
  if (!targetId || !chat) return null;

  const isRevoke = proto.type === 0 || proto.type === "REVOKE";
  if (isRevoke) {
    return {
      mutation_type: "revoke",
      chat_jid: chat.chat_jid,
      target_external_message_id: targetId,
      occurred_at: occurredAt,
    };
  }

  const isEdit = proto.type === 14 || proto.type === "MESSAGE_EDIT" || Boolean(proto.editedMessage);
  if (isEdit) {
    const editedText = extractTextFromEditedNode(proto.editedMessage);
    if (typeof editedText !== "string") return null;
    const cleanText = editedText.replace(/\u0000/g, "").trim().slice(0, MAX_CONTENT_LENGTH);
    if (!cleanText) return null;
    return {
      mutation_type: "edit",
      chat_jid: chat.chat_jid,
      target_external_message_id: targetId,
      content: cleanText,
      occurred_at: occurredAt,
    };
  }

  return null;
}

const BAILEYS_STATUS_MAP = new Map([
  [0, "failed"],
  ["ERROR", "failed"],
  [1, "pending"],
  ["PENDING", "pending"],
  [2, "sent"],
  ["SERVER_ACK", "sent"],
  [3, "delivered"],
  ["DELIVERY_ACK", "delivered"],
  [4, "read"],
  ["READ", "read"],
  [5, "read"],
  ["PLAYED", "read"],
]);

/**
 * Normalizes an entry from Baileys `messages.update` (`{ key, update }`) into
 * outbound delivery status progressions and/or inline message mutations.
 */
export function normalizeBaileysMessageStatusUpdate(entry) {
  const key = entry?.key;
  const update = entry?.update;
  if (!key || typeof key.id !== "string" || !key.id.trim() || !update || typeof update !== "object") {
    return null;
  }
  const chat = classifyChat(key);
  const externalMessageId = key.id.trim();
  const status = key.fromMe === true ? (BAILEYS_STATUS_MAP.get(update.status) ?? null) : null;

  let mutation = null;
  if (update.message && typeof update.message === "object" && chat) {
    mutation = extractBaileysMessageMutation({
      key,
      message: update.message,
      messageTimestamp: update.messageTimestamp ?? Math.floor(Date.now() / 1000),
    });
    if (!mutation) {
      const editedText = extractTextFromEditedNode(update.message);
      if (typeof editedText === "string" && editedText.trim()) {
        mutation = {
          mutation_type: "edit",
          chat_jid: chat.chat_jid,
          target_external_message_id: externalMessageId,
          content: editedText.replace(/\u0000/g, "").trim().slice(0, MAX_CONTENT_LENGTH),
          occurred_at: new Date().toISOString(),
        };
      }
    }
  } else if ((update.message === null || update.messageStubType === 1 || update.messageStubType === "REVOKE") && chat) {
    mutation = {
      mutation_type: "revoke",
      chat_jid: chat.chat_jid,
      target_external_message_id: externalMessageId,
      occurred_at: new Date().toISOString(),
    };
  }

  if (!status && !mutation) return null;
  return {
    external_message_id: externalMessageId,
    chat_jid: chat?.chat_jid ?? null,
    status,
    mutation,
  };
}
