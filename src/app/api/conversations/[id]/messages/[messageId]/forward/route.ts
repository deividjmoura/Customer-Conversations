import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HARD_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const configuredMediaBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES);
const MAX_MEDIA_BYTES =
  Number.isSafeInteger(configuredMediaBytes) &&
  configuredMediaBytes > 0 &&
  configuredMediaBytes <= HARD_MAX_MEDIA_BYTES
    ? configuredMediaBytes
    : HARD_MAX_MEDIA_BYTES;

const MIME_EXTENSIONS: Record<string, { canonical: string; allowed: string[] }> = {
  "image/jpeg": { canonical: "jpg", allowed: ["jpg", "jpeg"] },
  "image/png": { canonical: "png", allowed: ["png"] },
  "image/webp": { canonical: "webp", allowed: ["webp"] },
  "image/gif": { canonical: "gif", allowed: ["gif"] },
  "image/heic": { canonical: "heic", allowed: ["heic", "heif"] },
  "application/pdf": { canonical: "pdf", allowed: ["pdf"] },
  "text/plain": { canonical: "txt", allowed: ["txt"] },
  "text/csv": { canonical: "csv", allowed: ["csv"] },
  "application/rtf": { canonical: "rtf", allowed: ["rtf"] },
  "application/msword": { canonical: "doc", allowed: ["doc"] },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    canonical: "docx",
    allowed: ["docx"],
  },
  "application/vnd.ms-excel": { canonical: "xls", allowed: ["xls"] },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    canonical: "xlsx",
    allowed: ["xlsx"],
  },
  "application/vnd.ms-powerpoint": { canonical: "ppt", allowed: ["ppt"] },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    canonical: "pptx",
    allowed: ["pptx"],
  },
  "audio/ogg": { canonical: "ogg", allowed: ["ogg", "opus"] },
  "audio/mpeg": { canonical: "mp3", allowed: ["mp3"] },
  "audio/mp4": { canonical: "m4a", allowed: ["m4a", "mp4"] },
  "audio/aac": { canonical: "aac", allowed: ["aac"] },
  "audio/webm": { canonical: "webm", allowed: ["webm"] },
  "video/mp4": { canonical: "mp4", allowed: ["mp4"] },
  "video/3gpp": { canonical: "3gp", allowed: ["3gp", "3gpp"] },
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  webm: "audio/webm",
  mp4: "video/mp4",
  "3gp": "video/3gpp",
};

interface AuthorizeForwardRow {
  source_message_id: string;
  message_type: "text" | "image" | "audio" | "video" | "document";
  content: string | null;
  media_storage_path: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  media_is_gif: boolean;
  target_connection_id: string;
  target_phone: string;
}

function resolveForwardedMediaMeta(
  row: AuthorizeForwardRow,
  blobType?: string,
): { mimeType: string; filename: string } | null {
  const pathExt = row.media_storage_path?.split(".").pop()?.toLowerCase() ?? "";
  const candidates = [
    row.media_mime_type?.split(";")[0]?.trim().toLowerCase(),
    blobType?.split(";")[0]?.trim().toLowerCase(),
    EXT_TO_MIME[pathExt],
    row.media_is_gif ? "image/gif" : undefined,
  ].filter((value): value is string => Boolean(value));

  const mimeType = candidates.find((candidate) => Boolean(MIME_EXTENSIONS[candidate]));
  if (!mimeType) return null;

  const spec = MIME_EXTENSIONS[mimeType];
  const rawBase = (row.media_filename ?? "")
    .replaceAll("/", "_")
    .replaceAll("\\", "_")
    .replace(/[\x00-\x1f\x7f]/g, "_")
    .trim()
    .slice(0, 160);

  if (!rawBase) {
    return { mimeType, filename: `encaminhado.${spec.canonical}` };
  }
  const lower = rawBase.toLowerCase();
  if (spec.allowed.some((ext) => lower.endsWith(`.${ext}`))) {
    return { mimeType, filename: rawBase };
  }
  return { mimeType, filename: `${rawBase}.${spec.canonical}` };
}

function mapForwardAuthorizationError(message: string, code?: string): { status: number; error: string } {
  const detail = `${code ?? ""} ${message}`.toLowerCase();
  if (code === "PGRST202" || detail.includes("could not find the function") || detail.includes("authorize_message_forward")) return { status: 503, error: "O encaminhamento ainda não está disponível. Atualize a configuração do sistema." };
  if (detail.includes("same_conversation_forward")) return { status: 422, error: "Escolha outra conversa: esta é a conversa atual." };
  if (detail.includes("source_message_not_found")) return { status: 404, error: "Mensagem de origem não encontrada ou sem permissão." };
  if (detail.includes("target_conversation_not_found") || detail.includes("conversation_not_found")) return { status: 404, error: "Conversa não encontrada ou sem permissão." };
  if (detail.includes("target_chat_unsupported") || detail.includes("target_chat_not_supported") || detail.includes("unsupported_forward_type") || detail.includes("unsupported_forward_message_type")) return { status: 422, error: "O encaminhamento está disponível apenas para conversas individuais compatíveis." };
  if (detail.includes("target_connection_inactive") || detail.includes("target_connection_not_connected")) return { status: 409, error: "A conexão WhatsApp do destinatário está desconectada. Reconecte-a antes de encaminhar." };
  if (detail.includes("customer_not_found") || detail.includes("target_customer_phone_invalid")) return { status: 422, error: "O destinatário não possui um telefone válido para envio." };
  if (detail.includes("empty_forward_message") || detail.includes("source_text_empty")) return { status: 422, error: "A mensagem selecionada está vazia e não pode ser encaminhada." };
  if (detail.includes("source_media_unavailable") || detail.includes("source_media_not_ready")) return { status: 409, error: "A mídia desta mensagem ainda não está disponível para encaminhamento." };
  if (detail.includes("source_media_path_invalid")) return { status: 422, error: "O arquivo desta mensagem não pôde ser validado com segurança." };
  if (detail.includes("invalid_forward_request")) return { status: 400, error: "Os dados do encaminhamento são inválidos." };
  if (detail.includes("forbidden") || detail.includes("not_authorized") || code === "42501") return { status: 403, error: "Você não tem permissão para encaminhar esta mensagem." };
  return { status: 403, error: "Não foi possível autorizar o encaminhamento. Verifique se o destinatário está disponível." };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> },
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const { id, messageId } = await params;
  if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(messageId)) {
    return NextResponse.json({ error: "Identificador inválido para encaminhamento." }, { status: 400 });
  }

  let targetConversationId = "";
  let requestId = "";
  try {
    const body = (await request.json()) as {
      targetConversationId?: unknown;
      requestId?: unknown;
    };
    targetConversationId =
      typeof body?.targetConversationId === "string" ? body.targetConversationId.trim() : "";
    requestId = typeof body?.requestId === "string" ? body.requestId.trim() : "";
  } catch {
    return NextResponse.json({ error: "Corpo da solicitação inválido." }, { status: 400 });
  }

  if (!UUID_PATTERN.test(targetConversationId)) {
    return NextResponse.json({ error: "Selecione uma conversa de destino válida." }, { status: 400 });
  }
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    return NextResponse.json({ error: "Identificador de envio inválido." }, { status: 400 });
  }

  if (targetConversationId === id) {
    return NextResponse.json({ error: "Escolha outra conversa: esta é a conversa atual." }, { status: 422 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });
  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;
  const targetScopeError = await guardConversationScope(request, supabase, targetConversationId);
  if (targetScopeError) return targetScopeError;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para encaminhar mensagens." }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem encaminhar mensagens." }, { status: 403 });
  }

  const { data: forwardData, error: forwardError } = await supabase.rpc("authorize_message_forward", {
    p_source_conversation_id: id,
    p_source_message_id: messageId,
    p_target_conversation_id: targetConversationId,
  });

  if (forwardError) {
    const mapped = mapForwardAuthorizationError(forwardError.message ?? "", forwardError.code);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  const scope = (Array.isArray(forwardData) ? forwardData[0] : forwardData) as AuthorizeForwardRow | undefined;
  if (
    !scope ||
    typeof scope.target_connection_id !== "string" ||
    typeof scope.target_phone !== "string" ||
    typeof scope.source_message_id !== "string"
  ) {
    return NextResponse.json({ error: "Não foi possível autorizar o encaminhamento." }, { status: 403 });
  }

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço WhatsApp ainda não está configurado." }, { status: 503 });
  }

  void (async () => {
    try {
      await supabase.rpc("record_admin_access", {
        p_conversation_id: targetConversationId,
        p_action: "forward_message",
        p_metadata: {
          source_conversation_id: id,
          source_message_id: messageId,
        },
      });
    } catch {
      console.warn("Forward message audit failed.");
    }
  })();

  if (scope.message_type === "text") {
    const text = typeof scope.content === "string" ? scope.content.replace(/\u0000/g, "").trim() : "";
    if (!text || text.length > 4096) {
      return NextResponse.json(
        { error: "A mensagem selecionada não possui texto válido para encaminhar." },
        { status: 422 },
      );
    }

    try {
      const response = await fetch(`${serviceUrl}/connections/${scope.target_connection_id}/send`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${serviceToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          phone: scope.target_phone,
          text,
          requestId,
          isForwarded: true,
          forwardedFromMessageId: scope.source_message_id,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(35_000),
      });

      const result = (await response.json().catch(() => ({}))) as {
        accepted?: unknown;
        messageId?: unknown;
        duplicate?: unknown;
        error?: unknown;
      };
      if (!response.ok || result.accepted !== true || typeof result.messageId !== "string") {
        const error =
          typeof result.error === "string"
            ? result.error
            : "Não foi possível confirmar o encaminhamento. Confira a conversa de destino antes de tentar novamente.";
        return NextResponse.json({ error }, { status: response.ok ? 502 : response.status });
      }

      return NextResponse.json(
        {
          accepted: true,
          messageId: result.messageId,
          targetConversationId,
          ...(result.duplicate === true ? { duplicate: true } : {}),
        },
        { headers: { "cache-control": "no-store" } },
      );
    } catch {
      return NextResponse.json(
        {
          error:
            "Não foi possível confirmar o encaminhamento. Confira a conversa de destino antes de tentar novamente.",
        },
        { status: 502 },
      );
    }
  }

  // Mídia (image | audio | video | document): baixa os bytes privados sob a sessão autenticada (RLS)
  if (!scope.media_storage_path) {
    return NextResponse.json(
      { error: "A mídia desta mensagem ainda não está disponível para encaminhamento." },
      { status: 409 },
    );
  }

  const { data: blob, error: downloadError } = await supabase.storage
    .from("whatsapp-media")
    .download(scope.media_storage_path);
  if (downloadError || !blob) {
    return NextResponse.json(
      { error: "Não foi possível recuperar o arquivo original para encaminhamento." },
      { status: 502 },
    );
  }

  if (blob.size < 1 || blob.size > MAX_MEDIA_BYTES) {
    return NextResponse.json({ error: "O arquivo deve ter até 25 MB para encaminhamento." }, { status: 413 });
  }

  const mediaMeta = resolveForwardedMediaMeta(scope, blob.type);
  if (!mediaMeta) {
    return NextResponse.json(
      { error: "Formato de mídia não suportado para encaminhamento." },
      { status: 415 },
    );
  }

  const caption =
    typeof scope.content === "string" ? scope.content.replace(/\u0000/g, "").trim().slice(0, 1024) : "";

  try {
    const bytes = Buffer.from(await blob.arrayBuffer());
    const response = await fetch(`${serviceUrl}/connections/${scope.target_connection_id}/send-media`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        phone: scope.target_phone,
        base64: bytes.toString("base64"),
        mimeType: mediaMeta.mimeType,
        filename: mediaMeta.filename,
        caption,
        ptt: false,
        isGif: scope.media_is_gif === true,
        requestId,
        isForwarded: true,
        forwardedFromMessageId: scope.source_message_id,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });

    const result = (await response.json().catch(() => ({}))) as {
      accepted?: unknown;
      messageId?: unknown;
      mediaStored?: unknown;
      duplicate?: unknown;
      error?: unknown;
    };
    if (!response.ok || result.accepted !== true || typeof result.messageId !== "string") {
      const error =
        typeof result.error === "string"
          ? result.error
          : "Não foi possível confirmar o encaminhamento. Confira a conversa de destino antes de tentar novamente.";
      return NextResponse.json({ error }, { status: response.ok ? 502 : response.status });
    }

    return NextResponse.json(
      {
        accepted: true,
        messageId: result.messageId,
        targetConversationId,
        mediaStored: result.mediaStored === true,
        ...(result.duplicate === true ? { duplicate: true } : {}),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "Não foi possível confirmar o encaminhamento. Confira a conversa de destino antes de tentar novamente.",
      },
      { status: 502 },
    );
  }
}
