import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { callConnectionService, getServiceConfig, isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

/** Remove somente cadastro acidental sem conversas e sem sessão Baileys. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isConnectionId(id)) return NextResponse.json({ error: "Identificador de conexão inválido." }, { status: 400 });

  // O serviço usa service_role para excluir. Confirme antes, sob RLS, que o
  // cadastro pertence ao tenant do administrador que iniciou a operação.
  const { data: connection, error: connectionError } = await guard.supabase
    .from("whatsapp_connections")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (connectionError) {
    console.error("WhatsApp connection ownership check failed.");
    return NextResponse.json({ error: "Não foi possível verificar a conexão." }, { status: 500 });
  }
  if (!connection) {
    return NextResponse.json({ error: "Conexão não encontrada nesta organização." }, { status: 404 });
  }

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

  const result = await callConnectionService(id, "delete-registration", { body: { expectedPhone }, timeoutMs: 15_000 });
  if (!result.ok) {
    const status = result.status === 400 ? 400 : result.status === 404 ? 404 : result.status === 503 ? 503 : 409;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json(result.data, { headers: { "cache-control": "no-store" } });
}
