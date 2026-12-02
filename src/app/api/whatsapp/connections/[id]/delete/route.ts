import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { fetchServiceConnections, getServiceConfig, isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

/** Remove somente cadastro acidental sem conversas e sem sessão Baileys. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isConnectionId(id)) return NextResponse.json({ error: "Identificador de conexão inválido." }, { status: 400 });

  const { defaultConnectionId } = getServiceConfig();
  if (!defaultConnectionId || id === defaultConnectionId) {
    return NextResponse.json({ error: "Não foi possível identificar com segurança a conexão principal. A exclusão foi bloqueada." }, { status: 409 });
  }

  let body: { expectedPhone?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Confirmação inválida." }, { status: 400 });
  }
  const expectedPhone = typeof body.expectedPhone === "string" ? body.expectedPhone.trim() : "";
  if (!expectedPhone) return NextResponse.json({ error: "Confirme o telefone exato antes de excluir." }, { status: 400 });

  const { data: connection, error: lookupError } = await guard.supabase
    .from("whatsapp_connections")
    .select("id, phone_number, connection_status")
    .eq("id", id)
    .maybeSingle();
  if (lookupError || !connection) return NextResponse.json({ error: "Conexão não encontrada nesta organização." }, { status: 404 });
  if (connection.phone_number !== expectedPhone) return NextResponse.json({ error: "O telefone digitado não corresponde ao cadastro." }, { status: 400 });
  if (connection.connection_status === "connected") return NextResponse.json({ error: "Esta conexão está ativa e não pode ser excluída." }, { status: 409 });

  const service = await fetchServiceConnections();
  if (!service.ok) return NextResponse.json({ error: "Não foi possível verificar a sessão Baileys. A exclusão foi bloqueada por segurança." }, { status: 503 });
  const live = service.connections.find((item) => item.connectionId === id || item.id === id);
  if (!live) return NextResponse.json({ error: "O serviço não confirmou o estado desta conexão. A exclusão foi bloqueada por segurança." }, { status: 409 });
  if (live.connected === true || live.registered === true || live.pairingPending === true) {
    return NextResponse.json({ error: "Esta conexão possui sessão ativa, registrada ou pareamento pendente. Não é seguro excluir o cadastro." }, { status: 409 });
  }
  if (live.connected !== false || live.registered !== false || live.pairingPending !== false) {
    return NextResponse.json({ error: "O serviço não forneceu confirmação suficiente sobre a sessão. A exclusão foi bloqueada." }, { status: 409 });
  }

  const { data, error } = await guard.supabase.rpc("delete_unpaired_whatsapp_connection", {
    p_connection_id: id, p_expected_phone: expectedPhone,
  });
  if (error) {
    const message = error.message ?? "";
    if (message.includes("connection_has_conversations")) return NextResponse.json({ error: "Este número já possui conversas. O cadastro não pode ser excluído para preservar o histórico." }, { status: 409 });
    if (message.includes("connection_active")) return NextResponse.json({ error: "Esta conexão está ativa e não pode ser excluída." }, { status: 409 });
    if (message.includes("phone_confirmation_mismatch")) return NextResponse.json({ error: "O telefone digitado não corresponde ao cadastro." }, { status: 400 });
    if (message.includes("connection_not_found")) return NextResponse.json({ error: "Conexão não encontrada nesta organização." }, { status: 404 });
    console.error("Unpaired WhatsApp connection deletion failed.", { code: message.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível excluir o cadastro." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, connection: data }, { headers: { "cache-control": "no-store" } });
}
