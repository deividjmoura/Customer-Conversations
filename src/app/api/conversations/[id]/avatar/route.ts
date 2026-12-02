import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";
import { callConnectionService, isConnectionId, normalizePhone } from "@/lib/whatsapp/connection-service";

export const dynamic = "force-dynamic";

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Retorna a URL temporária da foto do contato consultada na sessão WhatsApp
 * proprietária da conversa. A consulta é opcional: falhas retornam fallback.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;

  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) {
    return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  }

  const { data: conversation, error } = await guard.supabase
    .from("conversations")
    .select("whatsapp_connection_id, customers!inner(phone_number)")
    .eq("id", id)
    .maybeSingle();

  if (error || !conversation) {
    return NextResponse.json({ url: null }, { status: 200, headers: { "cache-control": "private, max-age=300" } });
  }

  const connectionId = conversation.whatsapp_connection_id;
  const customer = conversation.customers as unknown as { phone_number?: string } | null;
  const normalized = normalizePhone(customer?.phone_number ?? "");
  if (!isConnectionId(connectionId) || !normalized.ok) {
    return NextResponse.json({ url: null }, { status: 200, headers: { "cache-control": "private, max-age=300" } });
  }

  const result = await callConnectionService(connectionId, "avatar", {
    body: { phone: normalized.phone },
    timeoutMs: 7_000,
  });

  const url = result.ok && typeof result.data.url === "string" && result.data.url.startsWith("https://")
    ? result.data.url
    : null;

  return NextResponse.json(
    { url },
    { status: 200, headers: { "cache-control": "private, max-age=1800" } },
  );
}
