import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAdminClient } from "./admin";

const KEYS = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe("cliente administrativo do Supabase (server-only)", () => {
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
    for (const key of KEYS) delete process.env[key];
  });
  afterEach(() => {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("não existe sem SUPABASE_SERVICE_ROLE_KEY (nunca cai para a chave anon)", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    expect(createAdminClient()).toBeNull();
  });

  it("é criado no servidor com a chave de serviço", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
    expect(createAdminClient()).not.toBeNull();
  });

  it("nenhum componente cliente importa o cliente administrativo e a chave nunca é NEXT_PUBLIC", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcDir)) {
      const text = readFileSync(file, "utf8");
      if (/NEXT_PUBLIC_SUPABASE_SERVICE_ROLE/.test(text)) offenders.push(`${file}: chave pública`);
      if (/^\s*["']use client["']/m.test(text) && /@\/lib\/supabase\/admin|supabase\/admin["']/.test(text)) {
        offenders.push(`${file}: componente cliente`);
      }
    }
    expect(offenders).toEqual([]);
    const importers = sourceFiles(srcDir)
      .filter((file) => /@\/lib\/supabase\/admin["']/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(srcDir, file))
      .sort();
    expect(importers).toEqual(
      [
        path.join("app", "api", "account", "delete", "route.ts"),
        path.join("app", "api", "auth", "magic-link", "route.ts"),
        path.join("app", "api", "whatsapp", "connections", "[id]", "purge", "route.ts"),
      ].sort(),
    );
  });
});
