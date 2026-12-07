import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DELETE /api/conversations/[id]/messages/[messageId]
 *
 * Exclui a mensagem do PAINEL LOCAL (exclusão local, #145). O Baileys 7.0.0
 * não expõe exclusão de mensagens (nem para-mim, nem para-todos), portanto
 * esta ação oculta a mensagem do painel via marcador `locally_deleted_at` e
 * NÃO revoke a mensagem no WhatsApp. O escopo real é informado no resposta.
 *
 * Autorização: origem, escopo da conversa (org), admin, e validação server-side
 * da mensagem sob a mesma conversa/org via RPC `locally_delete_message`.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const { id, messageId } = await params;
  if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(messageId)) {
    return NextResponse.json({ error: "Identificador inválido para exclusão." }, { status: 400 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });
  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para excluir mensagens." }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem excluir mensagens." }, { status: 403 });
  }

  const { data: result, error: deleteError } = await supabase.rpc("locally_delete_message", {
    p_conversation_id: id,
    p_message_id: messageId,
  });

  if (deleteError) {
    const detail = deleteError.message ?? "";
    if (detail.includes("cross_tenant_message_delete")) {
      return NextResponse.json({ error: "Mensagem não encontrada nesta conversa." }, { status: 404 });
    }
    if (detail.includes("already_locally_deleted")) {
      return NextResponse.json(
        { error: "Esta mensagem já foi excluída do painel.", code: "already_locally_deleted" },
        { status: 409 },
      );
    }
    if (detail.includes("message_not_found") || detail.includes("conversation_not_found")) {
      return NextResponse.json({ error: "Mensagem não encontrada nesta conversa." }, { status: 404 });
    }
    if (detail.includes("not_authorized")) {
      return NextResponse.json({ error: "Não foi possível autorizar a exclusão." }, { status: 403 });
    }
    return NextResponse.json({ error: "Não foi possível excluir a mensagem." }, { status: 422 });
  }

  const row = (Array.isArray(result) ? result[0] : result) as
    | { deleted?: boolean; message_id?: string; scope?: { local_only?: boolean; whatsapp_revoked?: boolean } }
    | undefined;
  if (!row || row.deleted !== true) {
    return NextResponse.json({ error: "Não foi possível excluir a mensagem." }, { status: 422 });
  }

  // Auditoria fire-and-forget: não bloqueia a confirmação da exclusão local.
  void (async () => {
    try {
      await supabase.rpc("record_admin_access", {
        p_conversation_id: id,
        p_action: "local_delete_message",
        p_metadata: { message_id: messageId },
      });
    } catch {
      console.warn("Local message delete audit failed.");
    }
  })();

  return NextResponse.json(
    {
      deleted: true,
      messageId: row.message_id ?? messageId,
      // Escopo real: exclusão apenas local; a mensagem permanece no WhatsApp.
      scope: {
        local_only: true,
        whatsapp_revoked: false,
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
