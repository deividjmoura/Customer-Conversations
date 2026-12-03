import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { redactSignalSource, applySignalPatch } from "./patch-libsignal-logging.mjs";

test("console do Signal não avalia objetos/chaves/stack e patch é idempotente", () => {
  const original = 'console.info("Closing session:", session);\nconsole.error("Session error:" + e, e.stack);';
  const source = redactSignalSource(original);
  assert.doesNotMatch(source, /session\);|e\.stack|\+ e/);
  assert.equal(redactSignalSource(source), source);
  const messages = [];
  new Function("console", source)({ warn: (...args) => messages.push(args) });
  assert.equal(messages.length, 2);
  assert(messages.every((args) => args.length === 1 && typeof args[0] === "string"));
});

test("dependência instalada está redigida em todos os locais com console", async () => {
  await applySignalPatch();
  for (const name of ["session_record", "session_builder", "session_cipher", "curve", "queue_job"]) {
    const source = await readFile(new URL(`../node_modules/libsignal/src/${name}.js`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /console\.(?:info|error|warn)\((?!"Signal operation diagnostic)/);
  }
});
