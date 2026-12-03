import { phoneScopeFromParams } from "@/lib/phone-scope";
import { redirect } from "next/navigation";
import { getDashboardData } from "@/lib/data/conversations";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ connection?: string; conversation?: string; archived?: string; mode?: string | string[]; connectionIds?: string | string[] }> }) {
  const params = await searchParams;
  const data = await getDashboardData({ connectionId: params.connection, phoneScope: phoneScopeFromParams(params), archived: params.archived === "1" });

  if (!data) {
    // Sem sessão válida ou sem organização provisionada -> tela de login sem loop.
    redirect("/login?auth_error=provisioning_failed");
  }

  // No chat opens by default. A notification may explicitly request a chat,
  // but it must exist in the connection/archive scope already validated above.
  const initialConversationId = data.conversations.find((c) => c.id === params.conversation)?.id ?? null;

  return (
    <DashboardShell
      key={`${data.preferenceKey}:${JSON.stringify(data.phoneScope)}:${data.selectedConnectionId}:${data.archived}:${initialConversationId}`}
      data={data}
      initialConversationId={initialConversationId}
    />
  );
}
