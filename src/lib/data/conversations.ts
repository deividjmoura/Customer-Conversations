// =====================================================================
// Provedor de dados (server-side).
// Decide entre o modo "supabase" (dados reais + RLS) e o modo "demo"
// (dados fictícios locais). A UI nunca sabe qual modo está ativo,
// exceto pelo rótulo de demonstração quando aplicável.
// =====================================================================

import { cookies } from "next/headers";
import { inboxPreferenceKey, resolveConnectionId } from "@/lib/inbox-scope";
import { normalizePhoneScope, isConnectionInPhoneScope, type PhoneScope } from "@/lib/phone-scope";
import type {
  ConversationSummary,
  ConversationTag,
  DashboardData,
  Message,
  MessagesPage,
  QuickReply,
} from "@/lib/types";
import { getDataMode } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { getDemoDashboardData, getDemoMessages } from "./demo-data";
import { getConnectionOverview } from "./connections";

export const DEFAULT_MESSAGE_PAGE_SIZE = 50;
const MAX_MESSAGE_PAGE_SIZE = 200;

type TagLinkRow = { conversation_id: string; tag_id: string };

export async function getDashboardData(options: { connectionId?: string; phoneScope?: PhoneScope; archived?: boolean } = {}): Promise<DashboardData | null> {
  const requestedScope = options.phoneScope ? normalizePhoneScope(options.phoneScope) : undefined;
  const requestedConnection = requestedScope?.mode === "single" ? requestedScope.connectionIds[0] ?? options.connectionId : options.connectionId;
  if (getDataMode() === "demo") {
    const demo = getDemoDashboardData();
    const selectedConnectionId = resolveConnectionId(demo.connections, requestedConnection);
    const phoneScope = normalizePhoneScope(options.phoneScope ?? { mode: "single", connectionIds: selectedConnectionId ? [selectedConnectionId] : [] });
    return { ...demo, phoneScope, selectedConnectionId, archived: options.archived === true,
      conversations: demo.conversations.filter((row) => isConnectionInPhoneScope(phoneScope, row.whatsapp_connection_id, demo.connections.map((c) => c.id)) && Boolean(row.archived_at) === Boolean(options.archived)) };
  }

  const supabase = await createClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  let profileResult = await supabase
    .from("profiles")
    .select("role, organization_id")
    .eq("id", user.id)
    .single();

  if (!profileResult.data?.organization_id && typeof supabase.rpc === "function") {
    const { error: provisionErr } = await supabase.rpc("provision_authenticated_account", {
      p_full_name: null,
      p_organization_name: null,
      p_invite_token: null,
    });
    if (!provisionErr) {
      profileResult = await supabase
        .from("profiles")
        .select("role, organization_id")
        .eq("id", user.id)
        .single();
    }
  }

  if (!profileResult.data?.organization_id) {
    return null;
  }

  const overview = await getConnectionOverview({ withService: profileResult.data?.role === "admin" });
  const preferenceKey = inboxPreferenceKey(user.id);
  const saved = (await cookies()).get(preferenceKey)?.value;
  const selectedConnectionId = resolveConnectionId(overview.connections, requestedConnection ?? saved);
  const phoneScope = normalizePhoneScope(options.phoneScope ?? { mode: "single", connectionIds: selectedConnectionId ? [selectedConnectionId] : [] });
  const authorizedIds = overview.connections.map((connection) => connection.id);
  const scopedIds = authorizedIds.filter((id) => isConnectionInPhoneScope(phoneScope, id, authorizedIds));
  // Query predicates match the UI contract; RLS remains the authorization boundary.
  let query = supabase.from("conversation_summaries").select("*");
  if (scopedIds.length === 1) query = query.eq("whatsapp_connection_id", scopedIds[0]);
  else if (scopedIds.length > 1) query = query.in("whatsapp_connection_id", scopedIds);
  else query = query.eq("whatsapp_connection_id", "00000000-0000-0000-0000-000000000000");
  query = options.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  const [conversationsResult, sellersResult, tagsResult, quickRepliesResult] = await Promise.all([
    query.order("last_message_at", { ascending: false }),
    supabase.from("sellers").select("id, name, avatar_url").order("name", { ascending: true }),
    supabase.from("conversation_tags").select("*").order("name", { ascending: true }),
    supabase.from("quick_replies").select("*").order("shortcut", { ascending: true }),
  ]);
  const ids = (conversationsResult.data ?? []).map((row) => row.id);
  const linksResult = ids.length
    ? await supabase.from("conversation_tag_links").select("conversation_id, tag_id").in("conversation_id", ids)
    : { data: [], error: null };

  if (conversationsResult.error) {
    throw new Error(`Falha ao carregar conversas: ${conversationsResult.error.message}`);
  }
  if (sellersResult.error) {
    console.error("Dashboard sellers query failed.");
    throw new Error("Falha ao carregar vendedores.");
  }
  // Etiquetas e respostas rápidas são recursos adicionais: uma falha (por
  // exemplo, migração ainda não aplicada) não deve derrubar o dashboard.
  if (tagsResult.error) console.warn("Conversation tags query failed.");
  if (quickRepliesResult.error) console.warn("Quick replies query failed.");
  if (linksResult.error) console.warn("Conversation tag links query failed.");

  const tagsByConversation = new Map<string, string[]>();
  for (const link of (linksResult.data ?? []) as TagLinkRow[]) {
    const current = tagsByConversation.get(link.conversation_id) ?? [];
    current.push(link.tag_id);
    tagsByConversation.set(link.conversation_id, current);
  }

  const conversations = ((conversationsResult.data ?? []) as ConversationSummary[]).map((item) => ({
    ...item,
    tag_ids: tagsByConversation.get(item.id) ?? [],
  }));

  return {
    mode: "supabase",
    phoneScope, selectedConnectionId, preferenceKey, archived: options.archived === true,
    conversations,
    sellers: (sellersResult.data ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      avatar_url: s.avatar_url,
    })),
    tags: (tagsResult.data ?? []) as ConversationTag[],
    quickReplies: (quickRepliesResult.data ?? []) as QuickReply[],
    connections: overview.connections,
    serviceAvailable: overview.serviceAvailable,
    organizationId: profileResult.data?.organization_id ?? null,
    isAdmin: profileResult.data?.role === "admin",
    userEmail: user.email ?? null,
  };
}

function normalizePageSize(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_MESSAGE_PAGE_SIZE;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_MESSAGE_PAGE_SIZE);
}

/**
 * Última página do histórico de uma conversa (ordem cronológica crescente),
 * com paginação por cursor estável (sent_at, id). Nunca inventa mensagens:
 * se o WhatsApp não entregou o histórico, a página vem vazia.
 */
export async function getConversationMessages(
  conversationId: string,
  options: { limit?: number; before?: string | null; beforeId?: string | null } = {},
): Promise<MessagesPage> {
  const limit = normalizePageSize(options.limit);

  if (getDataMode() === "demo") {
    const all = getDemoMessages(conversationId);
    const before = options.before ? Date.parse(options.before) : null;
    const beforeId = options.beforeId ?? null;
    const eligible =
      before === null || Number.isNaN(before)
        ? all
        : all.filter((message) => {
            const sentAt = Date.parse(message.sent_at);
            return sentAt < before || (sentAt === before && beforeId !== null && message.id < beforeId);
          });
    const page = eligible.slice(Math.max(0, eligible.length - limit));
    return {
      messages: page,
      hasMore: eligible.length > page.length,
      nextBefore: page[0]?.sent_at ?? null,
      nextBeforeId: page[0]?.id ?? null,
      error: null,
    };
  }

  const supabase = await createClient();
  if (!supabase) {
    return { messages: [], hasMore: false, nextBefore: null, nextBeforeId: null, error: "Sem conexão com o Supabase." };
  }

  // A leitura de mensagens não depende da auditoria: a auditoria é
  // fire-and-forget com tratamento de rejeição próprio, então uma RPC de
  // auditoria lenta ou travada não bloqueia nem atrasa a resposta de leitura.
  void (async () => {
    try {
      const { error: auditError } = await supabase.rpc("record_admin_access", {
        p_conversation_id: conversationId,
        p_action: "view",
      });
      if (auditError) console.warn("Conversation access audit failed.");
    } catch {
      console.warn("Conversation access audit failed.");
    }
  })();

  const { data, error } = await supabase.rpc("list_conversation_messages", {
    p_conversation_id: conversationId,
    p_limit: limit + 1,
    p_before_sent_at: options.before ?? null,
    p_before_id: options.beforeId ?? null,
  });

  if (error) {
    const message = error.message ?? "";
    if (message.includes("conversation_not_found")) {
      return { messages: [], hasMore: false, nextBefore: null, nextBeforeId: null, error: "Conversa não encontrada." };
    }
    return { messages: [], hasMore: false, nextBefore: null, nextBeforeId: null, error: message };
  }

  const rows = (data ?? []) as Message[];
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).slice().sort((a, b) => {
    const delta = Date.parse(a.sent_at) - Date.parse(b.sent_at);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });

  return {
    messages: page,
    hasMore,
    nextBefore: page[0]?.sent_at ?? null,
    nextBeforeId: page[0]?.id ?? null,
    error: null,
  };
}
