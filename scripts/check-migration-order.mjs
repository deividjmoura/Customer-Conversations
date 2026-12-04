import { readFile, readdir } from "node:fs/promises";

const directory = "supabase/migrations";
const available = new Set((await readdir(directory)).filter((name) => name.endsWith(".sql")));
const ordered = (await readFile("supabase/migrations.order", "utf8"))
  .split(/\r?\n/)
  .map((entry) => entry.trim())
  .filter(Boolean);
const names = ordered.map((entry) => entry.startsWith(`${directory}/`)
  ? entry.slice(directory.length + 1)
  : "");
const missing = names.filter((name) => !name || !available.has(name));
const unlisted = [...available].filter((name) => !names.includes(name));
const duplicates = names.filter((name, index) => names.indexOf(name) !== index);

if (missing.length || unlisted.length || duplicates.length) {
  throw new Error(
    `Migration order mismatch. Missing/invalid: ${missing.join(", ") || "none"}; unlisted: ${unlisted.join(", ") || "none"}; duplicates: ${duplicates.join(", ") || "none"}.`,
  );
}

console.log(`Migration order valid: ${ordered.length} files.`);
