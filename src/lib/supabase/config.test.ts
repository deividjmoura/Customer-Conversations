import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { isSupabaseConfigured, getDataMode, getSiteUrl, getSupabaseEnv } from "./config";

const ENV_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SITE_URL",
];

describe("supabase config / modo de dados", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {};
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("não está configurado quando as variáveis estão ausentes", () => {
    expect(isSupabaseConfigured()).toBe(false);
    expect(getDataMode()).toBe("demo");
  });

  it("não está configurado com só a URL", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    expect(isSupabaseConfigured()).toBe(false);
    expect(getDataMode()).toBe("demo");
  });

  it("está configurado com URL e chave anon", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    expect(isSupabaseConfigured()).toBe(true);
    expect(getDataMode()).toBe("supabase");
  });

  it("ignora whitespace nas variáveis", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "   ";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("getSupabaseEnv retorna os valores", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://app.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    expect(getSupabaseEnv()).toEqual({
      url: "https://app.supabase.co",
      anonKey: "anon-key",
    });
  });

  it("getSiteUrl usa NEXT_PUBLIC_SITE_URL quando definido", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://example.com";
    expect(getSiteUrl()).toBe("https://example.com");
  });

  it("getSiteUrl tem fallback padrão", () => {
    const url = getSiteUrl();
    expect(typeof url).toBe("string");
    expect(url.length).toBeGreaterThan(0);
  });
});
