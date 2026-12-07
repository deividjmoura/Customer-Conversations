import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

/**
 * Controla o envio de confirmações de leitura ao WhatsApp para a conexão.
 * A opção é sempre escopada à conexão e à organização do administrador; a
 * leitura interna do painel funciona independentemente da opção.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;

  const { id } = await params;
  if (!isConnectionId(id)) {
    return NextResponse.json({ error: "Identificador de conexão inválido.", code: "invalid_connection_id" }, { status: 400 });
  }

  let body: { enabled?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Informe se o envio está ligado ou desligado.", code: "invalid_body" }, { status: 400 });
  }

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "Informe se o envio está ligado ou desligado.", code: "invalid_read_receipts_value" }, { status: 400 });
  }

  const { data, error } = await guard.supabase.rpc("set_whatsapp_connection_read_receipts", {
    p_connection_id: id,
    p_enabled: body.enabled,
  });

  if (error) {
    const message = error.message ?? "";
    if (message.includes("admin_required") || message.includes("not_authenticated")) {
      return NextResponse.json({ error: "Somente administradores podem alterar esta configuração.", code: "admin_required" }, { status: 403 });
    }
    if (message.includes("connection_not_found")) {
      return NextResponse.json({ error: "Conexão não encontrada nesta organização.", code: "connection_not_found" }, { status: 404 });
    }
    if (message.includes("connection_deleting")) {
      return NextResponse.json({ error: "Esta conexão está em exclusão e não pode ser alterada.", code: "connection_deleting" }, { status: 409 });
    }
    console.error("WhatsApp connection read receipts update failed.", { code: message.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível salvar a configuração.", code: "read_receipts_update_failed" }, { status: 500 });
  }

  return NextResponse.json(
    { ok: true, sendReadReceipts: data === true },
    { headers: { "cache-control": "no-store" } },
  );
}
