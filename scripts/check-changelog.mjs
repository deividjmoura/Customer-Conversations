import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const changelog = await readFile("CHANGELOG.md", "utf8");
const unreleased = changelog.split("## [Unreleased]\n")[1]?.split(/\n## /)[0];
assert(unreleased, "CHANGELOG.md requires an Unreleased section");
for (const section of ["Added", "Changed", "Security"]) {
  const body = unreleased.split(`### ${section}\n`)[1]?.split(/\n### /)[0];
  assert(body && /^- \S.+/m.test(body), `Unreleased/${section} requires a release note`);
}
assert(!/\b(TODO|TBD|placeholder)\b/i.test(unreleased), "Release notes must be concrete");
console.log("Changelog OK: Unreleased includes concrete Added, Changed and Security notes.");
