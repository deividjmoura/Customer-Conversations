import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { sendConnectionReadReceipts } from "@/lib/whatsapp/connection-service";
import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";

export const dynamic = "force-dynamic";

/**
 * Marca a conversa como lida (unread_count = 0) via RPC escopada por
 * organização. Idempotente: abrir a mesma conversa várias vezes não soma
 * nem duplica contadores.
 *
 * Se o corpo incluir `messages` (chaves Baileys das mensagens lidas), a
 * confirmação de leitura é repassada ao serviço quando a conexão tem a
 * opção de envio ativada. É melhor esforço: o contador de lidas é atualizado
 * mesmo que o serviço esteja indisponível ou a opção esteja desligada.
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

  const connectionId = request.headers.get("x-whatsapp-connection-id");

  let messages: Array<{ remoteJid: string; id: string; participant?: string | null }> | null = null;
  try {
    const body = (await request.json()) as { messages?: unknown };
    if (Array.isArray(body.messages)) {
      messages = body.messages.filter(
        (item): item is { remoteJid: string; id: string; participant?: string | null } =>
          item !== null
          && typeof item === "object"
          && typeof (item as { remoteJid?: unknown }).remoteJid === "string"
          && (item as { remoteJid?: string }).remoteJid!.trim() !== ""
          && typeof (item as { id?: unknown }).id === "string"
          && (item as { id?: string }).id!.trim() !== "",
      );
    }
  } catch {
    // Corpo sem `messages`: só a leitura interna, comportamento original.
  }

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

  // Confirmações de leitura externas: melhor esforço, somente com a
  // opção da conexão ativada (o serviço decide internamente).
  if (messages && messages.length > 0 && connectionId) {
    try {
      await sendConnectionReadReceipts(connectionId, messages);
    } catch {
      // A leitura interna já foi confirmada; não expor falha de receipts.
    }
  }

  return NextResponse.json(
    { conversationId: id, unreadCount: (data as { unread_count?: number } | null)?.unread_count ?? 0 },
    { headers: { "cache-control": "no-store" } },
  );
}
