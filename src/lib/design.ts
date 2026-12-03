import type { ConversationSummary } from "@/lib/types";

/**
 * Organização visual do quadro de atendimento.
 *
 * As colunas são derivadas de estados REAIS do modelo (status da conversa e
 * contador de não lidas). Não criamos etapas de negócio novas e não existe
 * arrastar-e-soltar, porque o produto não altera o status da conversa.
 */
export type LaneId = "unread" | "open" | "pending" | "resolved";

export type LaneTone = "accent" | "neutral" | "warning" | "success";

export interface LaneDefinition {
  id: LaneId;
  title: string;
  hint: string;
  tone: LaneTone;
}

export const LANES: LaneDefinition[] = [
  {
    id: "unread",
    title: "Não lidas",
    hint: "Mensagens que ainda não foram abertas",
    tone: "accent",
  },
  {
    id: "open",
    title: "Em aberto",
    hint: "Conversas em atendimento",
    tone: "neutral",
  },
  {
    id: "pending",
    title: "Pendentes",
    hint: "Aguardando retorno do cliente",
    tone: "warning",
  },
  {
    id: "resolved",
    title: "Concluídas",
    hint: "Atendimentos concluídos",
    tone: "success",
  },
];

const LANE_BY_ID = new Map(LANES.map((lane) => [lane.id, lane]));

export function laneDefinition(id: LaneId): LaneDefinition {
  return LANE_BY_ID.get(id) ?? LANES[1];
}

/**
 * Regra de prioridade (determinística, cada conversa aparece em UMA coluna):
 * 1. qualquer não lida → Não lidas (fila de atenção);
 * 2. resolvida/encerrada → Concluídas;
 * 3. status pendente → Pendentes;
 * 4. restante → Em aberto.
 */
export function laneForConversation(conversation: ConversationSummary): LaneId {
  if (conversation.unread_count > 0) return "unread";
  if (conversation.status === "resolved" || conversation.status === "closed") return "resolved";
  if (conversation.status === "pending") return "pending";
  return "open";
}

export type DateWindow = "all" | "today" | "week" | "month";

export interface ConversationFilters {
  search: string;
  sellerId: string;
  /** Filtro por telefone da conexão WhatsApp (integração de produção). */
  connectionPhone: string;
  date: DateWindow;
  tagId: string | null;
}

export const DEFAULT_FILTERS: ConversationFilters = {
  search: "",
  sellerId: "all",
  connectionPhone: "all",
  date: "all",
  tagId: null,
};

export function countActiveFilters(filters: ConversationFilters): number {
  let count = 0;
  if (filters.search.trim()) count += 1;
  if (filters.sellerId !== "all") count += 1;
  if (filters.connectionPhone !== "all") count += 1;
  if (filters.date !== "all") count += 1;
  if (filters.tagId) count += 1;
  return count;
}

function startOfDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function matchesDate(iso: string | null, window: DateWindow, now: number): boolean {
  if (window === "all") return true;
  if (!iso) return false;
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return false;
  const today = startOfDay(now);
  const dayMs = 86_400_000;
  if (window === "today") return time >= today;
  if (window === "week") return time >= today - 6 * dayMs;
  return time >= today - 29 * dayMs;
}

export function previewTextOf(conversation: ConversationSummary): string {
  if (conversation.last_message_type && conversation.last_message_type !== "text") {
    return conversation.last_message_type === "image"
      ? "Imagem"
      : conversation.last_message_type === "audio"
        ? "Áudio"
        : conversation.last_message_type === "video"
          ? "Vídeo"
          : "Documento";
  }
  return conversation.last_message_content?.trim() || "Sem mensagens";
}

export function filterConversations(
  conversations: ConversationSummary[],
  filters: ConversationFilters,
  now: number = Date.now(),
): ConversationSummary[] {
  const query = filters.search.trim().toLowerCase();
  return conversations.filter((conversation) => {
    if (filters.sellerId !== "all" && conversation.seller_id !== filters.sellerId) return false;
    // Funcionalidade de produção preservada: filtrar pelo número WhatsApp
    // que atende a conversa (multi-contas no mesmo painel).
    if (filters.connectionPhone !== "all" && conversation.connection_phone !== filters.connectionPhone) {
      return false;
    }
    if (!matchesDate(conversation.last_message_at, filters.date, now)) return false;
    if (filters.tagId && !(conversation.tag_ids ?? []).includes(filters.tagId)) return false;
    if (query) {
      const haystack = [
        conversation.customer_name,
        conversation.customer_phone,
        conversation.seller_name,
        conversation.connection_phone,
        conversation.last_message_content ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export interface LaneGroup {
  lane: LaneDefinition;
  conversations: ConversationSummary[];
}

function sortByActivity(a: ConversationSummary, b: ConversationSummary): number {
  const timeA = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
  const timeB = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
  if (timeA !== timeB) return timeB - timeA;
  return a.customer_name.localeCompare(b.customer_name, "pt-BR");
}

export function groupIntoBoard(
  conversations: ConversationSummary[],
  filters: ConversationFilters = DEFAULT_FILTERS,
  now: number = Date.now(),
): LaneGroup[] {
  const filtered = filterConversations(conversations, filters, now);
  const buckets = new Map<LaneId, ConversationSummary[]>(
    LANES.map((lane) => [lane.id, [] as ConversationSummary[]]),
  );
  for (const conversation of filtered) {
    buckets.get(laneForConversation(conversation))?.push(conversation);
  }
  return LANES.map((lane) => ({
    lane,
    conversations: (buckets.get(lane.id) ?? []).sort(sortByActivity),
  }));
}

export interface BoardSummary {
  total: number;
  unreadConversations: number;
  unreadMessages: number;
  resolved: number;
  errorConnections: number;
}

export function summarizeBoard(conversations: ConversationSummary[]): BoardSummary {
  let unreadConversations = 0;
  let unreadMessages = 0;
  let resolved = 0;
  let errorConnections = 0;
  const erroredConnections = new Set<string>();
  for (const conversation of conversations) {
    if (conversation.unread_count > 0) {
      unreadConversations += 1;
      unreadMessages += conversation.unread_count;
    }
    if (conversation.status === "resolved" || conversation.status === "closed") resolved += 1;
    if (conversation.connection_status === "error" && !erroredConnections.has(conversation.whatsapp_connection_id)) {
      erroredConnections.add(conversation.whatsapp_connection_id);
      errorConnections += 1;
    }
  }
  return {
    total: conversations.length,
    unreadConversations,
    unreadMessages,
    resolved,
    errorConnections,
  };
}

/** Últimos 4 dígitos — identifica o número responsável sem poluir o cartão. */
export function phoneTail(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length > 4 ? digits.slice(-4) : digits;
}

/** Telefone em formato legível para exibição (mantém o valor original se não casar). */
export function prettyPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 13 && digits.startsWith("55")) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 12 && digits.startsWith("55")) {
    return `+${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 8)}-${digits.slice(8)}`;
  }
  return phone;
}
