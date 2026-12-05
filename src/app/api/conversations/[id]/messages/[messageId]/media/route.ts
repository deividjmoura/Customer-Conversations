import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { resolveRequestId } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_STORAGE_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[A-Za-z0-9._/-]{1,240}$/i;
const SIGNED_URL_TTL_SECONDS = 900;

function isSafeStoragePath(path: string | null | undefined): path is string {
  if (!path || typeof path !== "string") return false;
  if (path.includes("..") || path.includes("\\") || /[\u0000-\u001f]/.test(path)) return false;
  return SAFE_STORAGE_PATH.test(path);
}

/**
 * Emite uma URL temporária para uma mídia privada pertencente à conversa.
 * A leitura da mensagem e a assinatura do objeto passam pelo RLS da sessão
 * autenticada; o caminho do Storage nunca é aceito diretamente do navegador,
 * e mensagens apagadas/revogadas nunca recebem nova URL assinada.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  const requestId = resolveRequestId(request);
  const { id, messageId } = await params;
  if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(messageId)) {
    return NextResponse.json(
      { error: "Identificador inválido." },
      { status: 400, headers: { "x-request-id": requestId } },
    );
  }

  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase não configurado." },
      { status: 503, headers: { "x-request-id": requestId } },
    );
  }

  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "Faça login para acessar a mídia." },
      { status: 401, headers: { "x-request-id": requestId } },
    );
  }

  const { data: message, error } = await supabase
    .from("messages")
    .select("media_storage_path, media_mime_type, media_filename, media_download_status, media_is_gif, revoked_at")
    .eq("id", messageId)
    .eq("conversation_id", id)
    .maybeSingle();

  if (error || !message) {
    return NextResponse.json(
      { error: "Mídia não encontrada." },
      { status: 404, headers: { "x-request-id": requestId } },
    );
  }

  if (message.revoked_at) {
    return NextResponse.json(
      { error: "Esta mensagem foi apagada e a mídia não está mais disponível.", status: "revoked" },
      { status: 410, headers: { "cache-control": "no-store", "x-request-id": requestId } },
    );
  }

  if (message.media_download_status === "pending") {
    return NextResponse.json(
      { status: "pending" },
      { status: 202, headers: { "cache-control": "no-store", "retry-after": "2", "x-request-id": requestId } },
    );
  }

  if (message.media_download_status !== "ready" || !isSafeStoragePath(message.media_storage_path)) {
    return NextResponse.json(
      { error: "Esta mídia não está disponível para visualização.", status: message.media_download_status ?? "unavailable" },
      { status: 410, headers: { "cache-control": "no-store", "x-request-id": requestId } },
    );
  }

  const { data: signed, error: signError } = await supabase.storage
    .from("whatsapp-media")
    .createSignedUrl(message.media_storage_path, SIGNED_URL_TTL_SECONDS);

  if (signError || !signed?.signedUrl) {
    return NextResponse.json(
      { error: "Não foi possível preparar a visualização da mídia." },
      { status: 503, headers: { "x-request-id": requestId } },
    );
  }

  return NextResponse.json(
    {
      url: signed.signedUrl,
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      mimeType: message.media_mime_type,
      filename: message.media_filename,
      isGif: message.media_is_gif === true,
    },
    { headers: { "cache-control": "no-store", "x-request-id": requestId } },
  );
}
