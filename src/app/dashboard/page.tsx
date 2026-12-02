import { redirect } from "next/navigation";
import { getDashboardData } from "@/lib/data/conversations";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const data = await getDashboardData();

  if (!data) {
    // Sem usuário autenticado (modo Supabase) -> tela de login.
    redirect("/login");
  }

  // O dashboard deve iniciar sem conversa aberta; a seleção é sempre explícita do usuário.
  const initialConversationId = null;

  return (
    <DashboardShell
      data={data}
      initialConversationId={initialConversationId}
    />
  );
}
