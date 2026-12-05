import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PATCH_MARKER = "// CUSTOMER_CONVERSATIONS_PATCH: recover expired WhatsApp media URLs";
export const SUPPORTED_BAILEYS_VERSION = "7.0.0";

function fail(message) {
  throw new Error(`Baileys media-recovery patch failed: ${message}`);
}

/** Read the signature expiry (oe) only when it is unambiguous and valid hex. */
export function mediaLinkExpiry(link) {
  if (typeof link !== "string" || !link.trim()) return null;
  let parsed;
  try {
    parsed = new URL(link, "https://mmg.whatsapp.net");
  } catch {
    return null;
  }
  const values = parsed.searchParams.getAll("oe");
  if (values.length !== 1 || !/^[0-9a-f]+$/i.test(values[0])) return null;
  const seconds = Number.parseInt(values[0], 16);
  if (!Number.isSafeInteger(seconds) || seconds < 1) return null;
  const milliseconds = seconds * 1000;
  return Number.isSafeInteger(milliseconds) ? milliseconds : null;
}

function findMediaLink(value) {
  let node = value;
  for (let index = 0; index < 4; index += 1) {
    const wrapped = node?.ephemeralMessage?.message
      ?? node?.viewOnceMessage?.message
      ?? node?.viewOnceMessageV2?.message
      ?? node?.viewOnceMessageV2Extension?.message
      ?? node?.documentWithCaptionMessage?.message
      ?? node?.deviceSentMessage?.message;
    if (!wrapped) break;
    node = wrapped;
  }
  for (const key of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    const media = node?.[key];
    if (typeof media?.directPath === "string" && media.directPath) return media.directPath;
    if (typeof media?.url === "string" && media.url) return media.url;
  }
  return null;
}

/**
 * 403 is retryable only when the exact failed URL carries an expired `oe`.
 * Boom.data.url is authoritative because it identifies the request that failed.
 */
export function isExpiredMediaLinkError(error, message) {
  const failedLink = typeof error?.data?.url === "string" && error.data.url
    ? error.data.url
    : findMediaLink(message?.message);
  const expiry = mediaLinkExpiry(failedLink);
  return expiry !== null && expiry <= Date.now();
}

const HELPER_SOURCE = [
  mediaLinkExpiry.toString(),
  findMediaLink.toString(),
  isExpiredMediaLinkError.toString(),
].join("\n\n");

const STATUS_CONDITION = /typeof\s+error\??\.status\s*===\s*['"]number['"]\s*&&[\s\S]{0,240}?REUPLOAD_REQUIRED_STATUS\.includes\(\s*error\??\.status(?:\s+as\s+number)?\s*\)/;

export function patchSource(source) {
  if (typeof source !== "string" || !source.trim()) fail("messages.js is empty or unreadable");

  if (source.includes(PATCH_MARKER)) {
    const valid =
      source.includes("error?.output?.statusCode ?? error?.status") &&
      source.includes("isExpiredMediaLinkError(error, message)") &&
      source.includes("REUPLOAD_REQUIRED_STATUS.includes(error?.output?.statusCode ?? error?.status)");
    if (!valid) fail("a partial or unexpected media patch marker already exists");
    return { source, changed: false };
  }

  const statusAnchor = /const REUPLOAD_REQUIRED_STATUS = \[410, 404\];?/g;
  const anchors = [...source.matchAll(statusAnchor)];
  if (anchors.length !== 1) fail("the expected REUPLOAD_REQUIRED_STATUS declaration was not found exactly once");
  const anchor = anchors[0];
  const afterAnchor = anchor.index + anchor[0].length;
  const withHelpers = source.slice(0, afterAnchor)
    + "\n\n" + PATCH_MARKER + "\n" + HELPER_SOURCE + "\n"
    + source.slice(afterAnchor);

  const conditions = [...withHelpers.matchAll(new RegExp(STATUS_CONDITION.source, "g"))];
  if (conditions.length !== 1) {
    const index = withHelpers.indexOf("REUPLOAD_REQUIRED_STATUS.includes");
    const snippet = index < 0 ? "retry include not found" : withHelpers.slice(Math.max(0, index - 240), index + 180);
    fail(`the expected downloadMediaMessage status expression was not found exactly once; observed=${JSON.stringify(snippet)}`);
  }
  const condition = conditions[0];
  const replacement = [
    "typeof (error?.output?.statusCode ?? error?.status) === 'number' && (",
    "  REUPLOAD_REQUIRED_STATUS.includes(error?.output?.statusCode ?? error?.status) ||",
    "  ((error?.output?.statusCode ?? error?.status) === 403 && isExpiredMediaLinkError(error, message))",
    ")",
  ].join("\n");
  const patched = withHelpers.slice(0, condition.index)
    + replacement
    + withHelpers.slice(condition.index + condition[0].length);

  if (
    !patched.includes(PATCH_MARKER) ||
    !patched.includes("error?.output?.statusCode ?? error?.status") ||
    !patched.includes("isExpiredMediaLinkError(error, message)") ||
    !patched.includes("REUPLOAD_REQUIRED_STATUS.includes(error?.output?.statusCode ?? error?.status)")
  ) {
    fail("the media retry patch could not be verified after insertion");
  }
  return { source: patched, changed: true };
}

export function assertSupportedVersion(version) {
  if (version !== SUPPORTED_BAILEYS_VERSION) {
    fail(`expected @whiskeysockets/baileys ${SUPPORTED_BAILEYS_VERSION}, found ${String(version)}`);
  }
}

export async function applyPatch({
  packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
} = {}) {
  const dependencyDirectory = resolve(packageDirectory, "node_modules/@whiskeysockets/baileys");
  let dependency;
  try {
    dependency = JSON.parse(await readFile(resolve(dependencyDirectory, "package.json"), "utf8"));
  } catch {
    fail("the installed @whiskeysockets/baileys package could not be found");
  }
  assertSupportedVersion(dependency.version);

  const target = resolve(dependencyDirectory, "lib/Utils/messages.js");
  let source;
  try {
    source = await readFile(target, "utf8");
  } catch {
    fail("the installed lib/Utils/messages.js file could not be read");
  }

  const result = patchSource(source);
  if (result.changed) {
    await writeFile(target, result.source, "utf8");
    process.stdout.write("Applied local Baileys expired-media recovery patch.\n");
  } else {
    process.stdout.write("Local Baileys expired-media recovery patch already present.\n");
  }
  return result.changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await applyPatch();
}
