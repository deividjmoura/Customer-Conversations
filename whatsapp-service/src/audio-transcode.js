import { spawn } from "node:child_process";
import { MAX_OUTBOUND_MEDIA_BYTES } from "./media-validation.js";

const MAX_OUTPUT_BYTES = MAX_OUTBOUND_MEDIA_BYTES;

export function transcodeWebmToOgg(buffer, { spawnProcess = spawn, timeoutMs = 30_000 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return Promise.reject(new Error("invalid_audio_input"));
  }

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess(
        "ffmpeg",
        [
          "-nostdin",
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          "pipe:0",
          "-map",
          "0:a:0",
          "-vn",
          "-c:a",
          "libopus",
          "-b:a",
          "64k",
          "-f",
          "ogg",
          "pipe:1",
        ],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
    } catch {
      reject(new Error("audio_transcoder_unavailable"));
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (error, output) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(output);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(new Error("audio_transcode_timeout"));
    }, timeoutMs);

    child.stderr.resume();
    child.stdout.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        finish(new Error("audio_transcode_too_large"));
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    child.on("error", () => finish(new Error("audio_transcoder_unavailable")));
    child.on("close", (code) => {
      if (settled) return;
      if (code !== 0 || total === 0) {
        finish(new Error("audio_transcode_failed"));
        return;
      }
      const output = Buffer.concat(chunks, total);
      if (output.subarray(0, 4).toString("ascii") !== "OggS") {
        finish(new Error("audio_transcode_invalid_output"));
        return;
      }
      finish(null, output);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(buffer);
  });
}
