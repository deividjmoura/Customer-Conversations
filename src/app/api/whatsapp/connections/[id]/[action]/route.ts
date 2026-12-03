import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { callConnectionService, isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

const ACTIONS = new Set(["disconnect", "reconnect", "reset"]);

/**
 * Ação individual por conexão.
 *
 * `disconnect` NÃO é exclusão: registra a intenção no banco
 * (`auto_connect=false`), encerra o socket e preserva credenciais,
 * mensagens, conversas e o próprio registro da conexão.
 *
 * `reconnect` reabilita a restauração e pede reconexão sem apagar nada.
 * `reset` é a única operação que apaga o diretório de autenticação e exige
 * confirmação explícita para uma sessão registrada e conectada.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; action: string }> },
) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { supabase } = guard;

  const { id, action } = await params;
  if (!isConnectionId(id)) {
    return NextResponse.json({ error: "Identificador de conexão inválido." }, { status: 400 });
  }
  if (!ACTIONS.has(action)) {
    return NextResponse.json({ error: "Ação não suportada para a conexão." }, { status: 404 });
  }

  let body: Record<string, unknown> = {};
  if (action === "reset") {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }

  // 1. Estado de intenção no banco (RLS + RPC administrativa).
  if (action === "disconnect" || action === "reconnect") {
    const rpcName =
      action === "disconnect" ? "disconnect_whatsapp_connection" : "enable_whatsapp_connection";
    const { data, error } = await supabase.rpc(rpcName, { p_connection_id: id });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("connection_not_found")) {
        return NextResponse.json({ error: "Conexão não encontrada nesta organização." }, { status: 404 });
      }
      if (message.includes("connection_deleting")) {
        return NextResponse.json(
          { error: "Esta conexão está em exclusão definitiva e não pode ser reativada.", code: "connection_deleting" },
          { status: 409 },
        );
      }
      if (message.includes("admin_required") || message.includes("not_authenticated")) {
        return NextResponse.json(
          { error: "Somente administradores podem gerenciar as conexões do WhatsApp." },
          { status: 403 },
        );
      }
      console.error("WhatsApp connection lifecycle RPC failed.", { code: message.slice(0, 80) });
      return NextResponse.json(
        { error: "Não foi possível atualizar o estado da conexão." },
        { status: 500 },
      );
    }

    const result = await callConnectionService(id, action, { timeoutMs: 20_000 });
    const database = data ?? null;
    if (!result.ok) {
      // O banco já registra a intenção; o serviço pode estar fora ou antigo.
      return NextResponse.json(
        {
          ok: false,
          action,
          connectionId: id,
          database,
          serviceConfirmed: false,
          warning:
            action === "disconnect"
              ? "A desconexão foi registrada, mas o serviço WhatsApp não confirmou. A sessão pode continuar ativa até o próximo reinício do serviço; nenhuma credencial foi apagada."
              : "A reconexão foi registrada, mas o serviço WhatsApp não confirmou. A sessão será restaurada quando o serviço reiniciar.",
          error: result.error,
          code: result.code,
        },
        { status: result.unreachable ? 502 : result.status },
      );
    }

    return NextResponse.json({
      ok: true,
      action,
      connectionId: id,
      database,
      serviceConfirmed: true,
      service: result.data,
    });
  }

  // reset: apenas o serviço altera o diretório de autenticação.
  // Verificação de pertencimento à organização (RLS-scoped) antes de acionar
  // o serviço: impede que um admin resete a sessão de uma conexão de outra
  // organização, igual ao que disconnect/reconnect já garantem via RPC.
  const { data: owned, error: ownershipError } = await supabase
    .from("whatsapp_connections")
    .select("id, deletion_requested_at")
    .eq("id", id)
    .maybeSingle();
  if (ownershipError) {
    return NextResponse.json(
      { ok: false, action, connectionId: id, error: "Não foi possível confirmar a conexão." },
      { status: 500 },
    );
  }
  if (!owned) {
    return NextResponse.json(
      { ok: false, action, connectionId: id, error: "Conexão não encontrada nesta organização." },
      { status: 404 },
    );
  }

  if ((owned as { deletion_requested_at?: string | null }).deletion_requested_at) {
    // Uma conexão em exclusão definitiva nunca volta a parear sozinha.
    return NextResponse.json(
      {
        ok: false,
        action,
        connectionId: id,
        error: "Esta conexão está em exclusão definitiva. Conclua a exclusão em vez de redefinir a sessão.",
        code: "connection_deleting",
      },
      { status: 409 },
    );
  }

  const result = await callConnectionService(id, "reset", {
    body: { confirm: body.confirm === true },
    timeoutMs: 20_000,
  });
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, action, connectionId: id, error: result.error, code: result.code },
      { status: result.status },
    );
  }
  return NextResponse.json(
    { ok: true, action, connectionId: id, serviceConfirmed: true, service: result.data },
    { status: 202 },
  );
}
