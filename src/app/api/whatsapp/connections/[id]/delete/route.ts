import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { callConnectionService, getServiceConfig, isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

/**
 * Remove somente cadastro acidental sem conversas e sem sessão Baileys.
 *
 * Verificação de pertencimento à organização: antes de acionar o serviço,
 * consulta o registro via cliente Supabase. A RLS (`organization_id =
 * current_org_id()`) retorna vazio para uma conexão de outra organização,
 * bloqueando a exclusão — igual ao que as rotas de disconnect/reconnect
 * já garantem via RPC administrativa.
 */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { supabase } = guard;
  const { id } = await params;
  if (!isConnectionId(id)) {
    return NextResponse.json({ error: "Identificador de conexão inválido." }, { status: 400 });
  }

  const { defaultConnectionId } = getServiceConfig();
  if (!defaultConnectionId || id === defaultConnectionId) {
    return NextResponse.json({ error: "Não foi possível identificar com segurança a conexão principal. A exclusão foi bloqueada." }, { status: 409 });
  }

  // RLS-scoped: uma conexão de outra organização não é visível para este
  // administrador, então a exclusão é bloqueada antes de chegar ao serviço.
  const { data: owned, error: ownershipError } = await supabase
    .from("whatsapp_connections")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (ownershipError) {
    return NextResponse.json({ error: "Não foi possível confirmar a conexão." }, { status: 500 });
  }
  if (!owned) {
    return NextResponse.json({ error: "Conexão não encontrada nesta organização." }, { status: 404 });
  }

  let body: { expectedPhone?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Confirmação inválida." }, { status: 400 });
  }
  const expectedPhone = typeof body.expectedPhone === "string" ? body.expectedPhone.trim() : "";
  if (!expectedPhone) {
    return NextResponse.json({ error: "Confirme o telefone exato antes de excluir." }, { status: 400 });
  }

  const result = await callConnectionService(id, "delete-registration", { body: { expectedPhone }, timeoutMs: 15_000 });
  if (!result.ok) {
    const status = result.status === 400 ? 400 : result.status === 404 ? 404 : result.status === 503 ? 503 : 409;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json(result.data, { headers: { "cache-control": "no-store" } });
}
