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

  const initialConversationId = data.conversations[0]?.id ?? null;

  return (
    <DashboardShell
      data={data}
      initialConversationId={initialConversationId}
    />
  );
}
