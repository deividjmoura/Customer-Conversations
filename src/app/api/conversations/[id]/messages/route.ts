import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/supabase/config";
import { getConversationMessages } from "@/lib/data/conversations";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const { messages, error } = await getConversationMessages(id);

  if (error) {
    return NextResponse.json({ error }, { status: 500 });
  }

  return NextResponse.json({ messages });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const expectedOrigin = new URL(getSiteUrl()).origin;
  const requestOrigin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  let suppliedOrigin: string | null = requestOrigin;
  try {
    if (!suppliedOrigin && referer) suppliedOrigin = new URL(referer).origin;
  } catch {
    suppliedOrigin = null;
  }
  if (!suppliedOrigin || suppliedOrigin !== expectedOrigin) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const { id } = await params;
  if (!id) return NextResponse.json({ error: "ID inválido." }, { status: 400 });

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para enviar mensagens." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem enviar mensagens." }, { status: 403 });
  }

  let text: string;
  try {
    const body = await request.json();
    text = typeof body.text === "string" ? body.text.replace(/\u0000/g, "").trim() : "";
  } catch {
    return NextResponse.json({ error: "Corpo da mensagem inválido." }, { status: 400 });
  }
  if (!text || text.length > 4096) {
    return NextResponse.json({ error: "A mensagem deve conter entre 1 e 4096 caracteres." }, { status: 400 });
  }

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id, customer_id, whatsapp_connection_id")
    .eq("id", id)
    .maybeSingle();
  if (conversationError || !conversation) {
    return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
  }

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("phone_number")
    .eq("id", conversation.customer_id)
    .maybeSingle();
  if (customerError || !customer || !/^\+[1-9]\d{9,14}$/.test(customer.phone_number)) {
    return NextResponse.json({ error: "O telefone do cliente não está em um formato válido para envio." }, { status: 422 });
  }

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço WhatsApp ainda não está configurado." }, { status: 503 });
  }

  try {
    const response = await fetch(`${serviceUrl}/send`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        connectionId: conversation.whatsapp_connection_id,
        phone: customer.phone_number,
        text,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(35_000),
    });
    const result = await response.json().catch(() => ({})) as {
      accepted?: unknown;
      messageId?: unknown;
      error?: unknown;
    };
    if (!response.ok || result.accepted !== true || typeof result.messageId !== "string") {
      const error = typeof result.error === "string"
        ? result.error
        : "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.";
      return NextResponse.json({ error }, { status: response.ok ? 502 : response.status });
    }

    try {
      await supabase.rpc("record_admin_access", {
        p_conversation_id: id,
        p_action: "send_message",
      });
    } catch {
      console.warn("Outbound message audit failed.");
    }

    return NextResponse.json(
      { accepted: true, messageId: result.messageId },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({
      error: "Não foi possível confirmar o envio. Confira a conversa antes de tentar novamente.",
    }, { status: 502 });
  }
}
