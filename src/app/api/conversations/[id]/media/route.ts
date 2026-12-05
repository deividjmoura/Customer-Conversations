import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";
import { createSlidingWindowRateLimiter } from "@/lib/http/rate-limiter";
import { logStructured, resolveRequestId } from "@/lib/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const outboundMediaRateLimiter = createSlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 40,
});
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HARD_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const configuredMediaBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES);
const MAX_MEDIA_BYTES =
  Number.isSafeInteger(configuredMediaBytes) &&
  configuredMediaBytes > 0 &&
  configuredMediaBytes <= HARD_MAX_MEDIA_BYTES
    ? configuredMediaBytes
    : HARD_MAX_MEDIA_BYTES;

const ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/webm",
]);

const MAX_MULTIPART_STREAM_BYTES = MAX_MEDIA_BYTES + 262_144;

async function readBoundedMultipartFormData(
  request: NextRequest,
  maxBytes: number,
): Promise<{ ok: true; formData: FormData } | { ok: false; tooLarge: boolean }> {
  if (!request.body) {
    return { ok: false, tooLarge: false };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, tooLarge: true };
        }
        chunks.push(value);
      }
    }
  } catch {
    return { ok: false, tooLarge: false };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body: combined,
    });
    const formData = await boundedRequest.formData();
    return { ok: true, formData };
  } catch {
    return { ok: false, tooLarge: false };
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) {
    return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return NextResponse.json({ error: "Envie o arquivo como multipart/form-data." }, { status: 400 });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES + 262_144) {
    return NextResponse.json({ error: "O arquivo deve ter até 25 MB." }, { status: 413 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });
  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para enviar arquivos." }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem enviar arquivos." }, { status: 403 });
  }

  const rateCheck = outboundMediaRateLimiter.consume(`outbound-media:${user.id}`);
  if (!rateCheck.allowed) {
    const traceId = resolveRequestId(request);
    logStructured("warn", "outbound.media.rate_limited", {
      requestId: traceId,
      userId: user.id,
      conversationId: id,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
    return NextResponse.json(
      { error: "Muitos arquivos enviados em sequência. Aguarde alguns segundos antes de tentar novamente." },
      {
        status: 429,
        headers: {
          "retry-after": String(rateCheck.retryAfterSeconds),
          "x-request-id": traceId,
        },
      },
    );
  }

  const parsedForm = await readBoundedMultipartFormData(request, MAX_MULTIPART_STREAM_BYTES);
  if (!parsedForm.ok) {
    return NextResponse.json(
      {
        error: parsedForm.tooLarge
          ? "O arquivo deve ter até 25 MB."
          : "Não foi possível ler o arquivo enviado.",
      },
      { status: parsedForm.tooLarge ? 413 : 400 },
    );
  }
  const formData = parsedForm.formData;

  const file = formData.get("file");
  const requestIdRaw = formData.get("requestId");
  const requestId = typeof requestIdRaw === "string" ? requestIdRaw.trim() : "";
  if (!REQUEST_ID.test(requestId)) {
    return NextResponse.json({ error: "Identificador de envio inválido." }, { status: 400 });
  }
  if (!(file instanceof File) || file.size < 1) {
    return NextResponse.json({ error: "Selecione um arquivo válido para envio." }, { status: 400 });
  }
  if (file.size > MAX_MEDIA_BYTES) {
    return NextResponse.json({ error: "O arquivo deve ter até 25 MB." }, { status: 413 });
  }

  const mimeType = file.type.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_MIMES.has(mimeType)) {
    return NextResponse.json(
      { error: "Tipo de arquivo não suportado. Envie imagens, PDF, documentos Office, texto ou áudio." },
      { status: 415 },
    );
  }

  const captionRaw = formData.get("caption");
  const caption = typeof captionRaw === "string" ? captionRaw.replace(/\u0000/g, "").trim() : "";
  if (caption.length > 1024) {
    return NextResponse.json({ error: "A legenda deve conter até 1024 caracteres." }, { status: 400 });
  }
  const ptt = formData.get("ptt") === "true";
  if (ptt && !["audio/ogg", "audio/webm"].includes(mimeType)) {
    return NextResponse.json(
      { error: "Mensagens de voz exigem gravação compatível (Ogg/Opus ou WebM)." },
      { status: 415 },
    );
  }

  let resolvedScope: {
    connection_id: string;
    phone: string | null;
    target_jid?: string;
    chat_type?: string;
  } | null = null;

  const { data: targetScope, error: targetScopeError } = await supabase.rpc("send_outbound_target", {
    p_conversation_id: id,
  });

  if (targetScopeError) {
    const targetMsg = targetScopeError.message ?? "";
    const isMissingTargetRpc =
      targetScopeError.code === "PGRST202" ||
      targetMsg.includes("Could not find the function public.send_outbound_target");
    if (!isMissingTargetRpc) {
      if (targetMsg.includes("conversation_not_found")) {
        return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
      }
      if (targetMsg.includes("customer_not_found") || targetMsg.includes("invalid_outbound_target")) {
        return NextResponse.json(
          { error: "O destinatário da conversa não está em um formato válido para envio." },
          { status: 422 },
        );
      }
      if (targetMsg.includes("connection_deleting")) {
        return NextResponse.json(
          { error: "A conexão desta conversa está em exclusão definitiva. Novos envios estão bloqueados.", code: "connection_deleting" },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
    }
  } else if (
    targetScope &&
    typeof targetScope.connection_id === "string" &&
    typeof targetScope.target_jid === "string"
  ) {
    resolvedScope = {
      connection_id: targetScope.connection_id,
      phone: typeof targetScope.phone === "string" ? targetScope.phone : null,
      target_jid: targetScope.target_jid,
      chat_type: typeof targetScope.chat_type === "string" ? targetScope.chat_type : "direct",
    };
  }

  if (!resolvedScope) {
    const { data: sendScope, error: sendScopeError } = await supabase.rpc("send_outbound_message", {
      p_conversation_id: id,
    });
    if (sendScopeError) {
      const message = sendScopeError.message ?? "";
      if (message.includes("conversation_not_found")) {
        return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
      }
      if (message.includes("customer_not_found")) {
        return NextResponse.json(
          { error: "O telefone do cliente não está em um formato válido para envio." },
          { status: 422 },
        );
      }
      if (message.includes("connection_deleting")) {
        return NextResponse.json(
          { error: "A conexão desta conversa está em exclusão definitiva. Novos envios estão bloqueados.", code: "connection_deleting" },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
    }
    if (sendScope && typeof sendScope.connection_id === "string" && typeof sendScope.phone === "string") {
      resolvedScope = {
        connection_id: sendScope.connection_id,
        phone: sendScope.phone,
        chat_type: "direct",
      };
    }
  }

  if (!resolvedScope) {
    return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
  }

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço WhatsApp ainda não está configurado." }, { status: 503 });
  }

  void (async () => {
    try {
      await supabase.rpc("record_admin_access", { p_conversation_id: id, p_action: "send_media" });
    } catch {
      console.warn("Outbound media audit failed.");
    }
  })();

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const response = await fetch(`${serviceUrl}/connections/${resolvedScope.connection_id}/send-media`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...(resolvedScope.phone ? { phone: resolvedScope.phone } : {}),
        ...(resolvedScope.target_jid ? { target: { jid: resolvedScope.target_jid } } : {}),
        base64: bytes.toString("base64"),
        mimeType,
        filename: file.name,
        caption,
        ptt,
        requestId,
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
      code?: unknown;
      outcomeState?: unknown;
    };
    if (!response.ok || result.accepted !== true || typeof result.messageId !== "string") {
      const error =
        typeof result.error === "string"
          ? result.error
          : "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.";
      return NextResponse.json(
        {
          error,
          ...(typeof result.code === "string" ? { code: result.code } : {}),
          ...(typeof result.outcomeState === "string" ? { outcomeState: result.outcomeState } : {}),
        },
        { status: response.ok ? 502 : response.status },
      );
    }

    return NextResponse.json(
      {
        accepted: true,
        messageId: result.messageId,
        mediaStored: result.mediaStored === true,
        ...(result.duplicate === true ? { duplicate: true } : {}),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente." },
      { status: 502 },
    );
  }
}
