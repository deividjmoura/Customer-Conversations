import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { transcodeWebmToOgg } from "./audio-transcode.js";

test("rejects empty audio without starting ffmpeg", async () => {
  let spawned = false;
  await assert.rejects(
    transcodeWebmToOgg(Buffer.alloc(0), { spawnProcess: () => { spawned = true; } }),
    { message: "invalid_audio_input" },
  );
  assert.equal(spawned, false);
});

test("transcodes browser audio into an Ogg stream", async () => {
  let args;
  const spawnProcess = (command, receivedArgs) => {
    assert.equal(command, "ffmpeg");
    args = receivedArgs;
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    child.stdin = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
    child.stdin.on("finish", () => {
      child.stdout.once("end", () => child.emit("close", 0));
      child.stdout.end(Buffer.from("OggSopus-data"));
    });
    return child;
  };

  const result = await transcodeWebmToOgg(Buffer.from("webm"), { spawnProcess });
  assert.equal(result.subarray(0, 4).toString("ascii"), "OggS");
  assert.ok(args.includes("libopus"));
  assert.ok(args.includes("pipe:0"));
  assert.ok(args.includes("pipe:1"));
});
