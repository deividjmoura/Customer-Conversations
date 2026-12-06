import test from "node:test";
import assert from "node:assert/strict";
import {
  PATCH_MARKER,
  assertSupportedVersion,
  isExpiredMediaLinkError,
  mediaLinkExpiry,
  patchSource,
} from "./patch-baileys-media-reupload.mjs";

const nowSeconds = Math.floor(Date.now() / 1000);
const past = (nowSeconds - 60).toString(16);
const future = (nowSeconds + 3600).toString(16);

function fixture() {
  return `const REUPLOAD_REQUIRED_STATUS = [410, 404];
const result = await downloadMsg().catch(async error => {
  if (ctx && typeof error?.status === 'number' && REUPLOAD_REQUIRED_STATUS.includes(error.status)) {
    logger.debug('sending reupload media request...');
    message = await ctx.reuploadRequest(message);
    return downloadMsg();
  }
  throw error;
});`;
}

test("patch reads Boom output.statusCode and retains fallback to error.status", () => {
  const { source, changed } = patchSource(fixture());
  assert.equal(changed, true);
  assert.match(source, /error\?\.output\?\.statusCode \?\? error\?\.status/);
  assert.match(source, /REUPLOAD_REQUIRED_STATUS\.includes\(error\?\.output\?\.statusCode \?\? error\?\.status\)/);
});

test("403 triggers reupload only when the exact failed link has expired", () => {
  const expired = `https://mmg.whatsapp.net/v/media?oe=${past}`;
  const futureLink = `https://mmg.whatsapp.net/v/media?oe=${future}`;
  assert.equal(isExpiredMediaLinkError({ data: { url: expired } }, {}), true);
  assert.equal(isExpiredMediaLinkError({ data: { url: futureLink } }, {}), false);
  assert.equal(isExpiredMediaLinkError({ data: { url: "https://mmg.whatsapp.net/v/media" } }, {}), false);
});

test("403 expiry parsing rejects ambiguous, malformed, or unsafe oe values", () => {
  for (const link of [
    "https://mmg.whatsapp.net/v/media",
    "https://mmg.whatsapp.net/v/media?oe=",
    "https://mmg.whatsapp.net/v/media?oe=0x1234",
    "https://mmg.whatsapp.net/v/media?oe=12zz",
    "https://mmg.whatsapp.net/v/media?oe=1&oe=2",
    "https://mmg.whatsapp.net/v/media?OE=1",
    "https://mmg.whatsapp.net/v/media#oe=1",
    "https://mmg.whatsapp.net/v/media?oe=ffffffffffffffff",
  ]) {
    assert.equal(mediaLinkExpiry(link), null, link);
  }
});

test("the URL attached to the download error wins over another URL on the message", () => {
  const expired = `https://mmg.whatsapp.net/v/media?oe=${past}`;
  const valid = `https://mmg.whatsapp.net/v/media?oe=${future}`;
  const message = { message: { imageMessage: { directPath: "/v/media?oe=" + future, url: expired } } };
  assert.equal(isExpiredMediaLinkError({ data: { url: valid } }, message), false);
  assert.equal(isExpiredMediaLinkError({}, message), false);
});

test("message fallback prefers directPath to url when the error has no URL", () => {
  const expired = "/v/media?oe=" + past;
  const message = { message: { imageMessage: { directPath: expired, url: `https://mmg.whatsapp.net/v/media?oe=${future}` } } };
  assert.equal(isExpiredMediaLinkError({}, message), true);
});

test("message fallback unwraps viewOnceMessageV2Extension and deviceSentMessage", () => {
  const expired = "/v/media?oe=" + past;
  for (const message of [
    { message: { viewOnceMessageV2Extension: { message: { imageMessage: { directPath: expired } } } } },
    { message: { deviceSentMessage: { message: { imageMessage: { directPath: expired } } } } },
  ]) {
    assert.equal(isExpiredMediaLinkError({}, message), true);
  }
});

test("message fallback unwraps deeply nested Baileys containers", () => {
  const expired = "/v/media?oe=" + past;
  const message = {
    message: {
      ephemeralMessage: { message: {
        viewOnceMessage: { message: {
          viewOnceMessageV2: { message: {
            viewOnceMessageV2Extension: { message: {
              deviceSentMessage: { message: { imageMessage: { directPath: expired } } },
            } },
          } },
        } },
      } },
    },
  };
  assert.equal(isExpiredMediaLinkError({}, message), true);
});

test("patch is idempotent", () => {
  const first = patchSource(fixture());
  const second = patchSource(first.source);
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(second.source, first.source);
  assert(first.source.includes(PATCH_MARKER));
});

test("unsupported Baileys versions fail closed", () => {
  assert.doesNotThrow(() => assertSupportedVersion("7.0.0"));
  assert.throws(() => assertSupportedVersion("7.0.1"), /expected @whiskeysockets\/baileys 7\.0\.0/);
});

test("unexpected upstream source fails closed", () => {
  assert.throws(() => patchSource("const unrelated = true;"), /REUPLOAD_REQUIRED_STATUS declaration/);
});

test("message fallback unwraps ephemeral and view-once media containers", () => {
  const expired = "/v/media?oe=" + past;
  const message = {
    message: {
      ephemeralMessage: {
        message: {
          viewOnceMessageV2: {
            message: { documentMessage: { directPath: expired } },
          },
        },
      },
    },
  };
  assert.equal(isExpiredMediaLinkError({}, message), true);
});
