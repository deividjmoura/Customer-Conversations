// =====================================================================
// Provedor de dados (server-side).
// Decide entre o modo "supabase" (dados reais + RLS) e o modo "demo"
// (dados fictícios locais). A UI nunca sabe qual modo está ativo,
// exceto pelo rótulo de demonstração quando aplicável.
//
// Isolamento: nenhum dado de tenant é armazenado em cache global/em memória
// entre requisições. Toda leitura ocorre sob o cliente Supabase da própria
// requisição autenticada (RLS private.current_org_id()).
// =====================================================================

import { cookies } from "next/headers";
import { inboxPreferenceKey, resolveConnectionId } from "@/lib/inbox-scope";
import { normalizePhoneScope, isConnectionInPhoneScope, type PhoneScope } from "@/lib/phone-scope";
import type {
  ConnectionOverview,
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
import { resolveConversationContactName } from "@/lib/whatsapp/contact-name";

export const DEFAULT_MESSAGE_PAGE_SIZE = 50;
const MAX_MESSAGE_PAGE_SIZE = 200;

// Preserve the existing PostgREST default maximum; only DOM rendering is progressive.
export const DEFAULT_CONVERSATION_PAGE_SIZE = 1_000;
const MAX_CONVERSATION_PAGE_SIZE = 1_000;
const SSR_SERVICE_STATUS_TIMEOUT_MS = 650;

type DashboardConversationRow = {
  id: string;
  organization_id: string;
  status: ConversationSummary["status"];
  unread_count: number;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
  chat_type?: ConversationSummary["chat_type"];
  chat_jid?: string;
  chat_name?: string | null;
  whatsapp_connection_id: string;
  archived_at?: string | null;
  customers: { name: string | null; phone_number: string | null; avatar_url: string | null } | null;
  sellers: { id: string; name: string; avatar_url: string | null } | null;
  whatsapp_connections: {
    phone_number: string;
    account_type: ConversationSummary["connection_type"];
    connection_status: ConversationSummary["connection_status"];
  } | null;
  messages: Array<{
    content: string | null;
    message_type: ConversationSummary["last_message_type"];
    direction: ConversationSummary["last_message_direction"];
    status: ConversationSummary["last_message_status"];
  }>;
  conversation_tag_links?: Array<{ tag_id: string }> | null;
};

const DASHBOARD_CONVERSATION_SELECT = [
  "id",
  "organization_id",
  "status",
  "unread_count",
  "last_message_at",
  "created_at",
  "updated_at",
  "chat_type",
  "chat_jid",
  "chat_name",
  "whatsapp_connection_id",
  "archived_at",
  "customers(name,phone_number,avatar_url)",
  "sellers!inner(id,name,avatar_url)",
  "whatsapp_connections!inner(phone_number,account_type,connection_status)",
  "messages(content,message_type,direction,status,sent_at,id)",
  "conversation_tag_links(tag_id)",
].join(",");

const TAG_SELECT = "id, organization_id, name, color, created_at, updated_at";
const QUICK_REPLY_SELECT = "id, organization_id, shortcut, content, created_by, created_at, updated_at";

function normalizeConversationLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_CONVERSATION_PAGE_SIZE;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_CONVERSATION_PAGE_SIZE);
}

function stripLiveServiceTelemetry(connections: ConnectionOverview[]): ConnectionOverview[] {
  return connections.map((conn) => ({
    ...conn,
    service_connected: null,
    service_registered: null,
    service_pairing_pending: null,
    service_last_close_code: null,
  }));
}

export async function getDashboardData(
  options: {
    connectionId?: string;
    phoneScope?: PhoneScope;
    archived?: boolean;
    conversationLimit?: number;
  } = {},
): Promise<DashboardData | null> {
  const conversationLimit = normalizeConversationLimit(options.conversationLimit);
  const requestedScope = options.phoneScope ? normalizePhoneScope(options.phoneScope) : undefined;
  const requestedConnection =
    requestedScope?.mode === "single"
      ? requestedScope.connectionIds[0] ?? options.connectionId
      : options.connectionId;

  if (getDataMode() === "demo") {
    const demo = getDemoDashboardData();
    const selectedConnectionId = resolveConnectionId(demo.connections, requestedConnection);
    const phoneScope = normalizePhoneScope(
      options.phoneScope ?? { mode: "single", connectionIds: selectedConnectionId ? [selectedConnectionId] : [] },
    );
    return {
      ...demo,
      phoneScope,
      selectedConnectionId,
      archived: options.archived === true,
      conversations: demo.conversations
        .filter(
          (row) =>
            isConnectionInPhoneScope(
              phoneScope,
              row.whatsapp_connection_id,
              demo.connections.map((c) => c.id),
            ) && Boolean(row.archived_at) === Boolean(options.archived),
        )
        .slice(0, conversationLimit),
    };
  }

  const supabase = await createClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const fetchTenantMetadataWave = () =>
    Promise.all([
      supabase.from("profiles").select("role, organization_id").eq("id", user.id).single(),
      getConnectionOverview({
        withService: true,
        serviceTimeoutMs: SSR_SERVICE_STATUS_TIMEOUT_MS,
        supabase,
      }),
      supabase.from("sellers").select("id, name, avatar_url").order("name", { ascending: true }),
      supabase.from("conversation_tags").select(TAG_SELECT).order("name", { ascending: true }),
      supabase.from("quick_replies").select(QUICK_REPLY_SELECT).order("shortcut", { ascending: true }),
      cookies(),
    ]);

  let [profileResult, overview, sellersResult, tagsResult, quickRepliesResult, cookieStore] =
    await fetchTenantMetadataWave();

  if (!profileResult.data?.organization_id && typeof supabase.rpc === "function") {
    const { error: provisionErr } = await supabase.rpc("provision_authenticated_account", {
      p_full_name: null,
      p_organization_name: null,
      p_invite_token: null,
    });
    if (!provisionErr) {
      [profileResult, overview, sellersResult, tagsResult, quickRepliesResult, cookieStore] =
        await fetchTenantMetadataWave();
    }
  }

  if (!profileResult.data?.organization_id) {
    return null;
  }

  const isAdmin = profileResult.data?.role === "admin";
  const effectiveConnections = isAdmin
    ? overview.connections
    : stripLiveServiceTelemetry(overview.connections);
  const effectiveServiceAvailable = isAdmin ? overview.serviceAvailable : false;

  const preferenceKey = inboxPreferenceKey(user.id);
  const saved = cookieStore.get(preferenceKey)?.value;
  const selectedConnectionId = resolveConnectionId(effectiveConnections, requestedConnection ?? saved);
  const phoneScope = normalizePhoneScope(
    options.phoneScope ?? { mode: "single", connectionIds: selectedConnectionId ? [selectedConnectionId] : [] },
  );
  const authorizedIds = effectiveConnections.map((connection) => connection.id);
  const scopedIds = authorizedIds.filter((id) => isConnectionInPhoneScope(phoneScope, id, authorizedIds));

  // Uma única query paginada de conversas com a última mensagem e vínculos de
  // etiquetas embutidos via PostgREST: elimina N+1, elimina round-trip extra e
  // evita query string gigante (.in com centenas de UUIDs).
  let query = supabase.from("conversations").select(DASHBOARD_CONVERSATION_SELECT);
  if (scopedIds.length === 1) query = query.eq("whatsapp_connection_id", scopedIds[0]);
  else if (scopedIds.length > 1) query = query.in("whatsapp_connection_id", scopedIds);
  else query = query.eq("whatsapp_connection_id", "00000000-0000-0000-0000-000000000000");
  query = options.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);

  const conversationsResult = await query
    .order("last_message_at", { ascending: false })
    .order("sent_at", { ascending: false, referencedTable: "messages" })
    .order("id", { ascending: false, referencedTable: "messages" })
    .limit(1, { referencedTable: "messages" })
    .limit(conversationLimit);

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

  const conversationRows = (conversationsResult.data ?? []) as unknown as DashboardConversationRow[];

  const conversations = conversationRows
    .filter((item) => item.sellers !== null && item.whatsapp_connections !== null)
    .map((item): ConversationSummary => {
      const latestMessage = item.messages?.[0];
      const tagIds = Array.isArray(item.conversation_tag_links)
        ? item.conversation_tag_links
            .map((link) => link?.tag_id)
            .filter((tagId): tagId is string => typeof tagId === "string" && tagId.length > 0)
        : [];
      return {
        id: item.id,
        organization_id: item.organization_id,
        status: item.status,
        unread_count: item.unread_count,
        last_message_at: item.last_message_at,
        created_at: item.created_at,
        updated_at: item.updated_at,
        customer_name: resolveConversationContactName(item.chat_type, item.chat_name, item.customers?.name),
        customer_phone: item.customers?.phone_number ?? "",
        customer_avatar: item.customers?.avatar_url ?? null,
        chat_type: item.chat_type,
        chat_jid: item.chat_jid,
        chat_name: item.chat_name?.trim() || null,
        seller_id: item.sellers!.id,
        seller_name: item.sellers!.name,
        seller_avatar: item.sellers!.avatar_url,
        connection_phone: item.whatsapp_connections!.phone_number,
        connection_type: item.whatsapp_connections!.account_type,
        connection_status: item.whatsapp_connections!.connection_status,
        whatsapp_connection_id: item.whatsapp_connection_id,
        archived_at: item.archived_at ?? null,
        last_message_content: latestMessage?.content ?? null,
        last_message_type: latestMessage?.message_type ?? null,
        last_message_direction: latestMessage?.direction,
        last_message_status: latestMessage?.status ?? null,
        tag_ids: tagIds,
      };
    });

  return {
    mode: "supabase",
    phoneScope,
    selectedConnectionId,
    preferenceKey,
    archived: options.archived === true,
    conversations,
    sellers: (sellersResult.data ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      avatar_url: s.avatar_url,
    })),
    tags: (tagsResult.data ?? []) as ConversationTag[],
    quickReplies: (quickRepliesResult.data ?? []) as QuickReply[],
    connections: effectiveConnections,
    serviceAvailable: effectiveServiceAvailable,
    organizationId: profileResult.data?.organization_id ?? null,
    isAdmin,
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
