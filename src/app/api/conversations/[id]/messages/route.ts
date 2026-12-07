import { guardConversationScope } from "@/lib/whatsapp/conversation-scope-guard";
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getConversationMessages } from "@/lib/data/conversations";
import { isSameOriginRequest } from "@/lib/http/request-guards";

export const dynamic = "force-dynamic";

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseBefore(value: string | null): { ok: true; value: string | null } | { ok: false } {
  if (!value) return { ok: true, value: null };
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return { ok: false };
  return { ok: true, value: new Date(parsed).toISOString() };
}

/**
 * Histórico paginado, em ordem cronológica crescente.
 *
 * Query: `limit` (1..200), `before` (ISO de sent_at) e `beforeId` (uuid de
 * desempate). `hasMore` e `nextBefore` permitem carregar as mensagens
 * anteriores sem duplicar nem pular linhas.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) {
    return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  }

  const url = new URL(request.url);
  if (url.searchParams.get("countOnly") === "1") {
    if (!request.headers.has("x-whatsapp-connection-id")) {
      return NextResponse.json({ error: "Conexão não informada." }, { status: 400 });
    }
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({}, { status: 503 });
    const scopeError = await guardConversationScope(request, supabase, id);
    if (scopeError) return scopeError;
    const { count, error } = await supabase
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", id);
    if (error) {
      console.error("Conversation message count query failed.");
      return NextResponse.json({ error: "Não foi possível carregar a contagem de mensagens." }, { status: 500 });
    }
    return NextResponse.json(
      { count: count ?? 0 },
      { headers: { "cache-control": "no-store" } },
    );
  }

  if (request.headers.has("x-whatsapp-connection-id")) {
    const supabase = await createClient();
    if (!supabase) return NextResponse.json({}, { status: 503 });
    const scopeError = await guardConversationScope(request, supabase, id);
    if (scopeError) return scopeError;
  }

  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw === null ? undefined : Number(limitRaw);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
    return NextResponse.json({ error: "Limite de mensagens inválido." }, { status: 400 });
  }

  const before = parseBefore(url.searchParams.get("before"));
  if (!before.ok) {
    return NextResponse.json({ error: "Cursor de paginação inválido." }, { status: 400 });
  }

  const { messages, hasMore, nextBefore, nextBeforeId, error } = await getConversationMessages(id, {
    limit,
    before: before.value,
    beforeId: url.searchParams.get("beforeId"),
  });

  if (error) {
    const status = error === "Conversa não encontrada." ? 404 : 500;
    return NextResponse.json({ error }, { status });
  }

  return NextResponse.json({ messages, hasMore, nextBefore, nextBeforeId });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  // Verificação de origem unificada (CSRF): rejeita cross-site antes de
  // qualquer acesso a banco. O helper `isSameOriginRequest` aceita a origem
  // configurada E o host que recebeu a requisição (Railway pode servir por
  // domínio gerado, com terminação TLS/proxy). Mantém uma única fonte de
  // verdade para a checagem e evita o falso 403 em ambientes com proxy.
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) {
    return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });
  const scopeError = await guardConversationScope(request, supabase, id);
  if (scopeError) return scopeError;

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
  let requestId: string;
  let body: { text?: unknown; requestId?: unknown; repliedToMessageId?: unknown } = {};
  try {
    body = await request.json();
    requestId = (body.requestId as string | undefined) ?? randomUUID();
    if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return NextResponse.json({ error: "Identificador de envio inválido." }, { status: 400 });
    }
    text = typeof body.text === "string" ? body.text.replace(/\u0000/g, "").trim() : "";
  } catch {
    return NextResponse.json({ error: "Corpo da mensagem inválido." }, { status: 400 });
  }
  if (!text || text.length > 4096) {
    return NextResponse.json({ error: "A mensagem deve conter entre 1 e 4096 caracteres." }, { status: 400 });
  }

  // Referência de reply (resposta): se fornecida, valida sob a organização do
  // usuário que a mensagem citada pertence à mesma conversa e mesma org.
  // Devolve a quote canônica (sender + trecho) para o compositor; em caso de
  // falha a resposta não cita nada — nunca inventamos referências inexistentes.
  let repliedToMessageId: string | null = null;
  let quotedMessage: {
    externalMessageId: string;
    fromMe: boolean;
    messageType: "text" | "image" | "audio" | "video" | "document";
    content: string | null;
    senderJid: string | null;
    mediaFilename: string | null;
    mediaMimeType: string | null;
  } | null = null;
  if (body.repliedToMessageId !== undefined && body.repliedToMessageId !== null) {
    if (typeof body.repliedToMessageId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.repliedToMessageId)) {
      return NextResponse.json({ error: "Identificador de mensagem citada inválido." }, { status: 400 });
    }
    repliedToMessageId = body.repliedToMessageId;
    const { data: quote, error: quoteError } = await supabase.rpc("authorize_message_reply_reference", {
      p_conversation_id: id,
      p_replied_to_message_id: repliedToMessageId,
    });
    if (quoteError) {
      const qmsg = quoteError.message ?? "";
      if (qmsg.includes("cross_tenant_reply_reference")) {
        return NextResponse.json({ error: "A mensagem citada não está disponível nesta conversa." }, { status: 422 });
      }
      if (qmsg.includes("conversation_not_found")) {
        return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
      }
      return NextResponse.json({ error: "Não foi possível validar a mensagem citada." }, { status: 422 });
    }
    if (quote && typeof quote.allowed === "boolean" && quote.allowed === true) {
      const externalMessageId =
        typeof quote.external_message_id === "string" ? quote.external_message_id.trim() : "";
      const messageType = quote.message_type;
      const isSupportedMessageType =
        messageType === "text" ||
        messageType === "image" ||
        messageType === "audio" ||
        messageType === "video" ||
        messageType === "document";

      // A quote sent to WhatsApp must use the actual WhatsApp stanza ID,
      // never the database UUID. Messages without that metadata keep the
      // internal reply relation but are sent without a WhatsApp quote.
      if (externalMessageId && isSupportedMessageType) {
        quotedMessage = {
          externalMessageId,
          fromMe: quote.direction === "outbound",
          messageType,
          content: typeof quote.content === "string" ? quote.content : null,
          senderJid: typeof quote.sender_jid === "string" ? quote.sender_jid : null,
          mediaFilename: typeof quote.media_filename === "string" ? quote.media_filename : null,
          mediaMimeType: typeof quote.media_mime_type === "string" ? quote.media_mime_type : null,
        };
      }
    } else {
      repliedToMessageId = null;
    }
  }

  // Autorização de envio com destino tipado (individual | group | broadcast):
  // a RPC valida, sob a org do usuário, que a conversa e a conexão pertencem
  // à mesma organização e devolve o destino canônico (JID) derivado da linha
  // da conversa — o navegador nunca escolhe conexão nem JID. Isso impede
  // envio cross-tenant mesmo com UUID de outra organização.
  //
  // `send_outbound_target` (0037) cobre os três tipos; o fallback para
  // `send_outbound_message` (0028) mantém compatibilidade com bancos que
  // ainda não aplicaram a 0037 durante o rollout — nesse caso apenas
  // conversas individuais são suportadas.
  const { data: target, error: targetError } = await supabase.rpc(
    "send_outbound_target",
    { p_conversation_id: id },
  );
  let sendScope: { connection_id: string; phone: string | null; chat_type?: string; target_jid?: string } | null = null;
  if (targetError) {
    const message = targetError.message ?? "";
    if (message.includes("conversation_not_found")) {
      return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
    }
    if (message.includes("customer_not_found")) {
      return NextResponse.json({ error: "O telefone do cliente não está em um formato válido para envio." }, { status: 422 });
    }
    if (message.includes("invalid_outbound_target")) {
      return NextResponse.json({ error: "Destino de envio inválido para esta conversa." }, { status: 422 });
    }
    if (message.includes("connection_deleting")) {
      return NextResponse.json(
        { error: "A conexão desta conversa está em exclusão definitiva. Novos envios estão bloqueados.", code: "connection_deleting" },
        { status: 409 },
      );
    }
    // Função ausente (migração 0037 ainda não aplicada): cai no contrato
    // individual legado apenas se o erro não for de autorização.
    const functionMissing =
      message.includes("send_outbound_target") &&
      (message.includes("does not exist") || message.includes("Could not find the function"));
    if (!functionMissing) {
      return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
    }
    const { data: legacyScope, error: legacyError } = await supabase.rpc(
      "send_outbound_message",
      { p_conversation_id: id },
    );
    if (legacyError) {
      const legacyMessage = legacyError.message ?? "";
      if (legacyMessage.includes("conversation_not_found")) {
        return NextResponse.json({ error: "Conversa não encontrada ou sem permissão." }, { status: 404 });
      }
      if (legacyMessage.includes("customer_not_found")) {
        return NextResponse.json({ error: "O telefone do cliente não está em um formato válido para envio." }, { status: 422 });
      }
      if (legacyMessage.includes("connection_deleting")) {
        return NextResponse.json(
          { error: "A conexão desta conversa está em exclusão definitiva. Novos envios estão bloqueados.", code: "connection_deleting" },
          { status: 409 },
        );
      }
      return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
    }
    if (legacyScope && typeof legacyScope.connection_id === "string" && typeof legacyScope.phone === "string") {
      sendScope = {
        connection_id: legacyScope.connection_id,
        phone: legacyScope.phone,
        chat_type: "direct",
      };
    }
  } else if (target && typeof target.connection_id === "string" && typeof target.target_jid === "string") {
    sendScope = {
      connection_id: target.connection_id,
      phone: typeof target.phone === "string" ? target.phone : null,
      chat_type: typeof target.chat_type === "string" ? target.chat_type : "direct",
      target_jid: target.target_jid,
    };
  }
  if (!sendScope) {
    return NextResponse.json({ error: "Não foi possível autorizar o envio." }, { status: 403 });
  }
  const connectionId = sendScope.connection_id;
  const phone = sendScope.phone;
  // O destino enviado ao serviço é SEMPRE o validado pela RPC; o corpo da
  // solicitação do navegador não contribui com nenhum identificador de chat.
  // Sem target_jid (fallback legado da 0028) o destino é o telefone E.164.
  const targetPayload = sendScope.target_jid
    ? { jid: sendScope.target_jid }
    : { type: "individual", phone };

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço WhatsApp ainda não está configurado." }, { status: 503 });
  }

  // A auditoria é fire-and-forget com timeout próprio: não deve atrasar nem
  // bloquear a confirmação do envio se a RPC de auditoria travar. O sucesso
  // do envio nunca depende da auditoria.
  void (async () => {
    try {
      const { error: auditError } = await supabase.rpc("record_admin_access", {
        p_conversation_id: id,
        p_action: "send_message",
      });
      if (auditError) console.warn("Outbound message audit failed.");
    } catch {
      console.warn("Outbound message audit failed.");
    }
  })();

  try {
    const response = await fetch(`${serviceUrl}/send`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        connectionId,
        phone,
        target: targetPayload,
        text,
        requestId,
        ...(repliedToMessageId ? { repliedToMessageId } : {}),
        ...(quotedMessage ? { quotedMessage } : {}),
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
