import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { transcodeWebmToOgg } from "./audio-transcode.js";

function fakeFfmpeg({ output = Buffer.from("OggS\x00\x02OpusHead"), code = 0 }) {
  return () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    child.stdin.on("finish", () => {
      if (output) child.stdout.write(output);
      child.stdout.end();
      child.emit("close", code);
    });
    return child;
  };
}

test("converte WebM em Ogg/Opus quando ffmpeg retorna saída válida", async () => {
  const result = await transcodeWebmToOgg(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), {
    spawnProcess: fakeFfmpeg({}),
  });
  assert.equal(result.subarray(0, 4).toString("ascii"), "OggS");
});

test("rejeita saída inválida ou falha do ffmpeg", async () => {
  await assert.rejects(
    () =>
      transcodeWebmToOgg(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), {
        spawnProcess: fakeFfmpeg({ output: Buffer.from("RIFF"), code: 0 }),
      }),
    /audio_transcode_invalid_output/,
  );

  await assert.rejects(
    () =>
      transcodeWebmToOgg(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), {
        spawnProcess: fakeFfmpeg({ output: Buffer.alloc(0), code: 1 }),
      }),
    /audio_transcode_failed/,
  );
});
