import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";

export const dynamic = "force-dynamic";

/**
 * Marca a conversa como lida (unread_count = 0) via RPC escopada por
 * organização. Idempotente: abrir a mesma conversa várias vezes não soma
 * nem duplica contadores.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { supabase } = guard;

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "ID inválido." }, { status: 400 });

  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;

  const { data, error } = await supabase.rpc("mark_conversation_read", {
    p_conversation_id: id,
  });

  if (error) {
    const message = error.message ?? "";
    if (message.includes("conversation_not_found")) {
      return NextResponse.json({ error: "Conversa não encontrada." }, { status: 404 });
    }
    console.error("Mark conversation read failed.", { code: message.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível marcar a conversa como lida." }, { status: 500 });
  }

  return NextResponse.json(
    { conversationId: id, unreadCount: (data as { unread_count?: number } | null)?.unread_count ?? 0 },
    { headers: { "cache-control": "no-store" } },
  );
}
