import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente administrativo (service_role) — EXCLUSIVO DO SERVIDOR.
 *
 * - A chave vem de `SUPABASE_SERVICE_ROLE_KEY` (sem prefixo `NEXT_PUBLIC_`),
 *   portanto nunca é embutida no bundle do navegador.
 * - Falha fechada se for importado/executado no navegador.
 * - Sem sessão persistida nem refresh: cada chamada é isolada.
 *
 * Use somente DEPOIS de validar, com o cliente do usuário (RLS), quem pede e
 * o que pede. Hoje o único uso é a solicitação de exclusão definitiva de
 * conexão, cuja RPC é `service_role` only.
 */
export function createAdminClient(): SupabaseClient | null {
  if (typeof window !== "undefined") {
    throw new Error("O cliente administrativo do Supabase só pode ser usado no servidor.");
  }
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { "x-client-info": "customer-conversations-server-admin" } },
  });
}
