// =====================================================================
// Provedor de dados (server-side).
// Decide entre o modo "supabase" (dados reais + RLS) e o modo "demo"
// (dados fictícios locais). A UI nunca sabe qual modo está ativo,
// exceto pelo rótulo de demonstração quando aplicável.
// =====================================================================

import type { ConversationSummary, DashboardData, Message } from "@/lib/types";
import { getDataMode } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { getDemoDashboardData, getDemoMessages } from "./demo-data";

export async function getDashboardData(): Promise<DashboardData | null> {
  if (getDataMode() === "demo") {
    return getDemoDashboardData();
  }

  const supabase = await createClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Papel do usuário (admin/member).
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  // Conversas da organização (a view já aplica a RLS).
  const { data: conversations, error } = await supabase
    .from("conversation_summaries")
    .select("*")
    .order("last_message_at", { ascending: false });

  if (error) {
    throw new Error(`Falha ao carregar conversas: ${error.message}`);
  }

  // Vendedores (para o filtro).
  const { data: sellers, error: sellersError } = await supabase
    .from("sellers")
    .select("id, name, avatar_url")
    .order("name", { ascending: true });

  if (sellersError) {
    console.error("Dashboard sellers query failed.");
    throw new Error("Falha ao carregar vendedores.");
  }

  return {
    mode: "supabase",
    conversations: (conversations ?? []) as ConversationSummary[],
    sellers: (sellers ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      avatar_url: s.avatar_url,
    })),
    isAdmin: profile?.role === "admin",
    userEmail: user.email ?? null,
  };
}

export async function getConversationMessages(
  conversationId: string,
): Promise<{ messages: Message[]; error: string | null }> {
  if (getDataMode() === "demo") {
    return { messages: getDemoMessages(conversationId), error: null };
  }

  const supabase = await createClient();
  if (!supabase) return { messages: [], error: "Sem conexão com o Supabase." };

  // A auditoria é best-effort: uma falha nela não deve bloquear a leitura.
  try {
    const { error: auditError } = await supabase.rpc("record_admin_access", {
      p_conversation_id: conversationId,
      p_action: "view",
    });
    if (auditError) console.warn("Conversation access audit failed.");
  } catch {
    console.warn("Conversation access audit failed.");
  }

  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("sent_at", { ascending: true });

  if (error) {
    return { messages: [], error: error.message };
  }

  return { messages: (data ?? []) as Message[], error: null };
}
