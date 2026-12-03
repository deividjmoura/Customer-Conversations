import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const connectionId = request.headers.get("x-whatsapp-connection-id");
  let body: { archived?: unknown } | null;
  try { body = await request.json(); } catch { body = null; }
  if (!UUID.test(id) || !connectionId || !UUID.test(connectionId) || typeof body?.archived !== "boolean") {
    return NextResponse.json({ error: "Conversa, conexão ou estado inválido." }, { status: 400 });
  }
  const { data, error } = await guard.supabase.rpc("set_conversation_archived", {
    p_conversation_id: id, p_connection_id: connectionId, p_archived: body.archived,
  });
  if (error) {
    return NextResponse.json({ error: "Não foi possível atualizar o arquivamento." }, {
      status: error.message?.includes("conversation_not_found") ? 404 : 500,
    });
  }
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
