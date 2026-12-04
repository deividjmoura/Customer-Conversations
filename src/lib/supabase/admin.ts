import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente administrativo (service_role) — EXCLUSIVO DO SERVIDOR.
 *
 * - A chave vem de `SUPABASE_SERVICE_ROLE_KEY` (sem prefixo `NEXT_PUBLIC_`),
 *   portanto nunca é embutida no bundle do navegador.
 * - Falha fechada se for importado/executado no navegador.
 * - Sem sessão persistida nem refresh: cada chamada é isolada.
 *
 * Use somente em rotas server-side estritamente escopadas para RPCs
 * exclusivas de `service_role`:
 *   1. solicitação/execução de exclusão definitiva de conexão WhatsApp (`0039`);
 *   2. consumo atômico do rate limit de autenticação (`public.consume_auth_rate_limit` em `0040`);
 *   3. exclusão integral retomável de organização e usuários Auth (`0041`).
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
