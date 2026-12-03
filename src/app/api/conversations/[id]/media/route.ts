import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HARD_MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const configuredMediaBytes = Number(process.env.WHATSAPP_MEDIA_MAX_BYTES);
const MAX_MEDIA_BYTES = Number.isSafeInteger(configuredMediaBytes) && configuredMediaBytes > 0 && configuredMediaBytes <= HARD_MAX_MEDIA_BYTES
  ? configuredMediaBytes
  : HARD_MAX_MEDIA_BYTES;
const MAX_REQUEST_BYTES = 36 * 1024 * 1024;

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

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return NextResponse.json({ error: "O arquivo deve ter até 25 MB." }, { status: 413 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para enviar arquivos." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem enviar arquivos." }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Formulário de arquivo inválido." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Selecione um arquivo para enviar." }, { status: 400 });
  }
  if (file.size < 1 || file.size > MAX_MEDIA_BYTES) {
    return NextResponse.json({ error: "O arquivo deve ter entre 1 byte e 25 MB." }, { status: 413 });
  }

  const mimeType = file.type.split(";")[0].trim().toLowerCase();
  const filename = file.name.replaceAll("/", "_").replaceAll("\\", "_").replace(/[\x00-\x1f\x7f]/g, "_").trim().slice(0, 180);
  const captionValue = form.get("caption");
  const caption = typeof captionValue === "string" ? captionValue.replace(/\u0000/g, "").trim().slice(0, 1024) : "";
  const ptt = form.get("ptt") === "true";
  const requestId = form.get("requestId");
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return NextResponse.json({ error: "Identificador de envio inválido." }, { status: 400 });
  }

  const { data: sendScope, error: sendScopeError } = await supabase.rpc(
    "send_outbound_message",
    { p_conversation_id: id },
  );
  if (sendScopeError) {
    const message = sendScopeError.message ?? "";
    if (message.includes("conversation_not_found")) {
      return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
    }
    if (message.includes("customer_not_found")) {
      return NextResponse.json({ error: "O telefone do cliente não está em um formato válido para envio." }, { status: 422 });
    }
    return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
  }
  if (!sendScope || typeof sendScope.connection_id !== "string" || typeof sendScope.phone !== "string") {
    return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
  }

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço WhatsApp ainda não está configurado." }, { status: 503 });
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const payload = {
    phone: sendScope.phone,
    base64: bytes.toString("base64"),
    mimeType,
    filename,
    caption,
    ptt,
    requestId,
  };

  void (async () => {
    try {
      const { error } = await supabase.rpc("record_admin_access", {
        p_conversation_id: id,
        p_action: "send_media",
      });
      if (error) console.warn("Outbound media audit failed.");
    } catch {
      console.warn("Outbound media audit failed.");
    }
  })();

  try {
    const response = await fetch(
      `${serviceUrl}/connections/${encodeURIComponent(sendScope.connection_id)}/send-media`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${serviceToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        cache: "no-store",
        signal: AbortSignal.timeout(110_000),
      },
    );
    const result = await response.json().catch(() => ({})) as {
      accepted?: unknown;
      messageId?: unknown;
      mediaStored?: unknown;
      error?: unknown;
    };
    if (!response.ok || result.accepted !== true || typeof result.messageId !== "string") {
      const error = typeof result.error === "string"
        ? result.error
        : "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.";
      return NextResponse.json({ error }, { status: response.ok ? 502 : response.status });
    }

    return NextResponse.json(
      {
        accepted: true,
        messageId: result.messageId,
        mediaStored: result.mediaStored === true,
        warning: result.mediaStored === true ? null : "A mídia foi enviada, mas não pôde ser arquivada no histórico.",
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({
      error: "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
    }, { status: 502 });
  }
}
