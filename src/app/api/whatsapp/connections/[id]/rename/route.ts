import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { isConnectionId } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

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

  let body: { displayName?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Informe um nome válido.", code: "invalid_body" }, { status: 400 });
  }

  if (typeof body.displayName !== "string") {
    return NextResponse.json({ error: "Informe um nome válido.", code: "invalid_connection_display_name" }, { status: 400 });
  }
  const displayName = body.displayName.trim();
  if (displayName.length > 80) {
    return NextResponse.json({ error: "O nome deve ter no máximo 80 caracteres.", code: "invalid_connection_display_name" }, { status: 400 });
  }

  const { data, error } = await guard.supabase.rpc("rename_whatsapp_connection", {
    p_connection_id: id,
    p_display_name: displayName || null,
  });

  if (error) {
    const message = error.message ?? "";
    if (message.includes("admin_required") || message.includes("not_authenticated")) {
      return NextResponse.json({ error: "Somente administradores podem renomear conexões.", code: "admin_required" }, { status: 403 });
    }
    if (message.includes("connection_not_found")) {
      return NextResponse.json({ error: "Conexão não encontrada nesta organização.", code: "connection_not_found" }, { status: 404 });
    }
    if (message.includes("connection_deleting")) {
      return NextResponse.json({ error: "Esta conexão está em exclusão e não pode ser renomeada.", code: "connection_deleting" }, { status: 409 });
    }
    console.error("WhatsApp connection rename failed.", { code: message.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível salvar o nome da conexão.", code: "rename_failed" }, { status: 500 });
  }

  return NextResponse.json(
    { ok: true, displayName: typeof data === "string" ? data : null },
    { headers: { "cache-control": "no-store" } },
  );
}
