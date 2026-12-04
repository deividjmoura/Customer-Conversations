import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import pino from "pino";
import { downloadMediaMessage } from "@whiskeysockets/baileys";

const logger = pino({ level: "silent" });

async function withMediaServer(run) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (request.url?.startsWith("/fresh")) {
      response.writeHead(500);
      response.end("retry reached fresh URL");
      return;
    }
    const status = request.url?.startsWith("/expired-410") ? 410
      : request.url?.startsWith("/expired-403") ? 403
      : 404;
    response.writeHead(status);
    response.end("expired media fixture");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run({ baseUrl, requests });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function mediaMessage(url) {
  return {
    key: { remoteJid: "1234567890@s.whatsapp.net", fromMe: false, id: randomBytes(8).toString("hex") },
    message: {
      imageMessage: {
        url,
        mediaKey: randomBytes(32),
        mimetype: "image/jpeg",
        fileSha256: randomBytes(32),
        fileEncSha256: randomBytes(32),
      },
    },
  };
}

async function expectFreshRetry({ baseUrl, requests }, path) {
  let reuploadCalls = 0;
  const original = mediaMessage(`${baseUrl}${path}`);
  await assert.rejects(
    downloadMediaMessage(original, "buffer", {}, {
      logger,
      reuploadRequest: async (message) => {
        reuploadCalls += 1;
        return {
          ...message,
          message: {
            ...message.message,
            imageMessage: { ...message.message.imageMessage, url: `${baseUrl}/fresh` },
          },
        };
      },
    }),
    (error) => error?.output?.statusCode === 500,
  );
  assert.equal(reuploadCalls, 1);
  assert.deepEqual(requests, [path, "/fresh"]);
}

test("HTTP 404 requests one media reupload and retries the refreshed URL", async () => {
  await withMediaServer((ctx) => expectFreshRetry(ctx, "/expired-404"));
});

test("HTTP 410 reads Boom.output.statusCode and requests one media reupload", async () => {
  await withMediaServer((ctx) => expectFreshRetry(ctx, "/expired-410"));
});

test("HTTP 403 requests reupload only when the failed URL's oe signature expired", async () => {
  const expiredOe = (Math.floor(Date.now() / 1000) - 60).toString(16);
  await withMediaServer((ctx) => expectFreshRetry(ctx, `/expired-403?oe=${expiredOe}`));
});

test("HTTP 403 with a future oe does not request reupload", async () => {
  const futureOe = (Math.floor(Date.now() / 1000) + 3600).toString(16);
  await withMediaServer(async ({ baseUrl, requests }) => {
    let reuploadCalls = 0;
    await assert.rejects(
      downloadMediaMessage(mediaMessage(`${baseUrl}/expired-403?oe=${futureOe}`), "buffer", {}, {
        logger,
        reuploadRequest: async (message) => {
          reuploadCalls += 1;
          return message;
        },
      }),
      (error) => error?.output?.statusCode === 403,
    );
    assert.equal(reuploadCalls, 0);
    assert.deepEqual(requests, [`/expired-403?oe=${futureOe}`]);
  });
});

test("HTTP 500 never requests media reupload", async () => {
  await withMediaServer(async ({ baseUrl, requests }) => {
    let reuploadCalls = 0;
    await assert.rejects(
      downloadMediaMessage(mediaMessage(`${baseUrl}/fresh`), "buffer", {}, {
        logger,
        reuploadRequest: async (message) => {
          reuploadCalls += 1;
          return message;
        },
      }),
      (error) => error?.output?.statusCode === 500,
    );
    assert.equal(reuploadCalls, 0);
    assert.deepEqual(requests, ["/fresh"]);
  });
});
