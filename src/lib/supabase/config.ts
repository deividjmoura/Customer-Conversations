/**
 * Detecção de configuração do Supabase.
 *
 * O projeto funciona em dois modos:
 *  - "supabase": variáveis reais presentes -> autenticação e dados reais.
 *  - "demo":     variáveis ausentes -> dados fictícios locais (sem conexão
 *                real com qualquer serviço), claramente rotulados na UI.
 */

export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseEnv();
  return url.trim().length > 0 && anonKey.trim().length > 0;
}

export type DataMode = "supabase" | "demo";

export function getDataMode(): DataMode {
  return isSupabaseConfigured() ? "supabase" : "demo";
}

export function getSiteUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ??
    (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000")
  );
}
