import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";

export const dynamic = "force-dynamic";

const STATUSES = new Set(["open", "pending", "resolved", "closed"]);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  }

  let payload: unknown;
  try { payload = await request.json(); } catch {
    return NextResponse.json({ error: "Corpo da solicitação inválido." }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Corpo da solicitação inválido." }, { status: 400 });
  }
  const body = payload as { status?: unknown; markUnread?: unknown };
  const status = typeof body.status === "string" ? body.status : null;
  const markUnread = body.markUnread === true;
  if ((status !== null && !STATUSES.has(status)) || (status === null && !markUnread)) {
    return NextResponse.json({ error: "Estado de atendimento inválido." }, { status: 400 });
  }

  const { data, error } = await guard.supabase.rpc("update_conversation_workflow", {
    p_conversation_id: id,
    p_status: status,
    p_mark_unread: markUnread,
  });
  if (error) {
    if (error.message?.includes("conversation_not_found")) {
      return NextResponse.json({ error: "Conversa não encontrada." }, { status: 404 });
    }
    console.error("Conversation workflow update failed.", { code: error.message?.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível atualizar o atendimento." }, { status: 500 });
  }
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
