import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PATCH_MARKER =
  "// CUSTOMER_CONVERSATIONS_PATCH: ignore incomplete link_code_companion_reg notifications";
const SUPPORTED_BAILEYS_VERSION = "7.0.0";

function fail(message) {
  throw new Error(`Baileys pairing compatibility patch failed: ${message}`);
}

export function patchSource(source) {
  if (typeof source !== "string" || source.length === 0) {
    fail("messages-recv.js is empty or unreadable");
  }

  if (source.includes(PATCH_MARKER)) {
    const guardIsComplete =
      source.includes("if (!getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub'))") &&
      source.includes("Ignoring incomplete link_code_companion_reg notification.") &&
      source.indexOf(PATCH_MARKER) < source.indexOf("const ref = toRequiredBuffer");
    if (!guardIsComplete) fail("a partial or unexpected patch marker already exists");
    return { source, changed: false };
  }

  const caseStart = source.indexOf("case 'link_code_companion_reg':");
  const caseEnd = source.indexOf("case 'privacy_token':", caseStart);
  if (caseStart < 0 || caseEnd < 0) {
    fail("the expected link_code_companion_reg switch case was not found");
  }

  const caseSource = source.slice(caseStart, caseEnd);
  const declaration = "const linkCodeCompanionReg = getBinaryNodeChild(node, 'link_code_companion_reg')";
  const declarationIndex = caseSource.indexOf(declaration);
  if (declarationIndex < 0 || caseSource.indexOf(declaration, declarationIndex + 1) >= 0) {
    fail("the expected link_code_companion_reg node declaration was not found exactly once");
  }

  const absoluteDeclarationIndex = caseStart + declarationIndex;
  const lineStart = source.lastIndexOf("\n", absoluteDeclarationIndex) + 1;
  const indent = source.slice(lineStart, absoluteDeclarationIndex);
  if (!/^[ \t]*$/.test(indent)) fail("unexpected indentation before the pairing node declaration");

  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const guard = [
    `${indent}${PATCH_MARKER}`,
    `${indent}if (!getBinaryNodeChildBuffer(linkCodeCompanionReg, 'primary_identity_pub')) {`,
    `${indent}\tlogger.debug('Ignoring incomplete link_code_companion_reg notification.');`,
    `${indent}\tbreak;`,
    `${indent}}`,
  ].join(newline);

  const declarationEnd = absoluteDeclarationIndex + declaration.length;
  const insertionPoint = declarationEnd + (source[declarationEnd] === ";" ? 1 : 0);
  const patched =
    source.slice(0, insertionPoint) +
    newline +
    guard +
    newline +
    source.slice(insertionPoint);

  const patchedCaseStart = patched.indexOf("case 'link_code_companion_reg':");
  const patchedCaseEnd = patched.indexOf("case 'privacy_token':", patchedCaseStart);
  const patchedCase = patched.slice(patchedCaseStart, patchedCaseEnd);
  if (
    patchedCase.indexOf(PATCH_MARKER) < 0 ||
    patchedCase.indexOf(PATCH_MARKER) > patchedCase.indexOf("toRequiredBuffer")
  ) {
    fail("the guard could not be placed before the pairing buffer reads");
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
  const dependencyDirectory = resolve(
    packageDirectory,
    "node_modules/@whiskeysockets/baileys",
  );
  let dependency;
  try {
    dependency = JSON.parse(
      await readFile(resolve(dependencyDirectory, "package.json"), "utf8"),
    );
  } catch {
    fail("the installed @whiskeysockets/baileys package could not be found");
  }

  assertSupportedVersion(dependency.version);

  const target = resolve(dependencyDirectory, "lib/Socket/messages-recv.js");
  let source;
  try {
    source = await readFile(target, "utf8");
  } catch {
    fail("the installed messages-recv.js file could not be read");
  }

  const result = patchSource(source);
  if (result.changed) {
    await writeFile(target, result.source, "utf8");
    process.stdout.write("Applied local Baileys pairing-notification compatibility patch.\n");
  } else {
    process.stdout.write("Local Baileys pairing-notification compatibility patch already present.\n");
  }
  return result.changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await applyPatch();
}
