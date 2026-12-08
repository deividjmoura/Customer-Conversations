import type { PhoneScope } from "./phone-scope";

// Tipos de domínio — espelham as tabelas do Supabase.

export type WhatsAppAccountType = "personal" | "business";
export type WhatsAppConnectionStatus =
  | "connected"
  | "disconnected"
  | "pending"
  | "error";
export type ConversationStatus = "open" | "pending" | "resolved" | "closed";
export type MessageDirection = "inbound" | "outbound";
export type MessageType = "text" | "image" | "audio" | "video" | "document";
export type MessageStatus = "sent" | "delivered" | "read" | "failed";
export type MessageSource = "live" | "history";
export type TagColor = "slate" | "brand" | "emerald" | "amber" | "rose" | "violet";

export interface Seller {
  id: string;
  organization_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  active: boolean;
  created_at: string;
}

export interface WhatsAppConnection {
  id: string;
  organization_id: string;
  seller_id: string;
  phone_number: string;
  /** Rótulo visual opcional; nunca usado como identidade ou autorização. */
  display_name?: string | null;
  account_type: WhatsAppAccountType;
  connection_status: WhatsAppConnectionStatus;
  auto_connect: boolean;
  disconnected_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  organization_id: string;
  name: string;
  phone_number: string;
  avatar_url: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  organization_id: string;
  customer_id: string;
  seller_id: string;
  whatsapp_connection_id: string;
  status: ConversationStatus;
  unread_count: number;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  organization_id: string;
  conversation_id: string;
  external_message_id: string | null;
  origin_connection_id?: string | null;
  direction: MessageDirection;
  message_type: MessageType;
  content: string | null;
  media_url: string | null;
  media_mime_type: string | null;
  media_filename: string | null;
  media_size_bytes: number | null;
  /** Caminho privado no bucket whatsapp-media; nunca é uma URL pública. */
  media_storage_path?: string | null;
  media_download_status?: "pending" | "ready" | "failed" | "skipped" | null;
  media_is_gif?: boolean;
  is_forwarded?: boolean;
  forwarded_from_message_id?: string | null;
  /** ID da mensagem citada quando esta é uma resposta (reply). */
  replied_to_message_id?: string | null;
  /** Timestamp de soft-delete local; mensagens marcadas não devem permanecer na timeline. */
  locally_deleted_at?: string | null;
  status: MessageStatus | null;
  sender_name: string | null;
  sender_jid?: string | null;
  source?: MessageSource | null;
  sent_at: string;
  created_at: string;
}

/**
 * Resumo de conversa para a lista lateral (vem da view
 * conversation_summaries). Já traz os dados de cliente, vendedor e
 * a última mensagem, evitando N+1 no carregamento da lista.
 */
export interface ConversationSummary {
  whatsapp_connection_id: string;
  archived_at?: string | null;
  id: string;
  organization_id: string;
  status: ConversationStatus;
  unread_count: number;
  last_message_at: string | null;
  created_at: string;
  updated_at?: string;
  customer_name: string;
  customer_phone: string;
  customer_avatar: string | null;
  chat_type?: "direct" | "group" | "broadcast";
  chat_jid?: string;
  chat_name?: string | null;
  seller_id: string;
  seller_name: string;
  seller_avatar: string | null;
  connection_phone: string;
  connection_type: WhatsAppAccountType;
  connection_status: WhatsAppConnectionStatus;
  /** Loaded on demand only while the contact profile is open. */
  message_count?: number | null;
  last_message_content: string | null;
  last_message_type: MessageType | null;
  /** Optional only when explicitly provided by the data source; never inferred from connection state. */
  last_message_direction?: MessageDirection;
  last_message_status?: MessageStatus | null;
  /** IDs das etiquetas vinculadas (preenchido pelo provedor de dados). */
  tag_ids?: string[];
}

export interface ConversationTag {
  id: string;
  organization_id: string;
  name: string;
  color: TagColor;
  created_at: string;
  updated_at: string;
}

export interface QuickReply {
  id: string;
  organization_id: string;
  shortcut: string;
  content: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Conexão + status ao vivo do serviço Baileys (quando disponível). */
export interface ConnectionOverview {
  id: string;
  seller_id: string;
  seller_name: string;
  phone_number: string;
  /** Rótulo visual opcional; ownership continua sendo UUID + organização. */
  display_name?: string | null;
  account_type: WhatsAppAccountType;
  connection_status: WhatsAppConnectionStatus;
  auto_connect: boolean;
  /** Envio de confirmações de leitura ao WhatsApp (opcional, padrão off). */
  send_read_receipts?: boolean;
  disconnected_at: string | null;
  service_connected: boolean | null;
  service_registered: boolean | null;
  service_pairing_pending: boolean | null;
  service_last_close_code: number | null;
  /** Exclusão definitiva solicitada (0039): conexão bloqueada até concluir. */
  deletion_requested_at?: string | null;
}

export interface DashboardData {
  phoneScope?: PhoneScope;
  selectedConnectionId?: string | null;
  preferenceKey?: string;
  archived?: boolean;
  mode: "supabase" | "demo";
  conversations: ConversationSummary[];
  sellers: Pick<Seller, "id" | "name" | "avatar_url">[];
  tags: ConversationTag[];
  quickReplies: QuickReply[];
  connections: ConnectionOverview[];
  serviceAvailable: boolean;
  organizationId: string | null;
  isAdmin: boolean;
  userEmail: string | null;
}

export interface MessagesPage {
  messages: Message[];
  hasMore: boolean;
  /** Cursor para carregar mensagens anteriores (ISO de sent_at + id). */
  nextBefore: string | null;
  nextBeforeId: string | null;
  error: string | null;
}

export const CONVERSATION_STATUS_LABELS: Record<ConversationStatus, string> = {
  open: "Aberta",
  pending: "Pendente",
  resolved: "Resolvida",
  closed: "Encerrada",
};

export const ACCOUNT_TYPE_LABELS: Record<WhatsAppAccountType, string> = {
  personal: "Pessoal",
  business: "Business",
};

export const MESSAGE_TYPE_LABELS: Record<MessageType, string> = {
  text: "Texto",
  image: "Imagem",
  audio: "Áudio",
  video: "Vídeo",
  document: "Documento",
};

export const CONNECTION_STATUS_LABELS: Record<WhatsAppConnectionStatus, string> = {
  connected: "Conectado",
  disconnected: "Desconectado",
  pending: "Aguardando pareamento",
  error: "Erro",
};

export const TAG_COLORS: TagColor[] = ["slate", "brand", "emerald", "amber", "rose", "violet"];
