import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MARKER = "// CUSTOMER_CONVERSATIONS: redact libsignal console diagnostics";
export function redactSignalSource(source) {
  if (source.startsWith(MARKER)) {
    if (/console\.(?:info|warn|error|log|debug)\((?!"Signal operation diagnostic)/.test(source)) throw new Error("Incomplete libsignal logging patch.");
    return source;
  }
  const patched = source.replace(/console\.(?:info|warn|error|log|debug)\([\s\S]*?\);/g,
    'console.warn("Signal operation diagnostic (sensitive details redacted).");');
  if (/console\.(?:info|warn|error|log|debug)\((?!"Signal operation diagnostic)/.test(patched)) {
    throw new Error("Unsupported libsignal logging format; refusing unsafe build.");
  }
  return `${MARKER}\n${patched}`;
}
export async function applySignalPatch(directory = resolve(dirname(fileURLToPath(import.meta.url)), "../node_modules/libsignal")) {
  const pkg = JSON.parse(await readFile(resolve(directory, "package.json"), "utf8"));
  if (pkg.version !== "6.0.0") throw new Error("Review libsignal log patch before dependency upgrade.");
  for (const file of ["session_record.js", "session_builder.js", "session_cipher.js", "queue_job.js", "curve.js"]) {
    const path = resolve(directory, "src", file);
    const source = await readFile(path, "utf8");
    const patched = redactSignalSource(source);
    if (patched !== source) await writeFile(path, patched);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await applySignalPatch();
