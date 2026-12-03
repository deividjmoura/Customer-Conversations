"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ConnectionOverview, DashboardData, Message } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  DEFAULT_FILTERS,
  groupIntoBoard,
  prettyPhone,
  summarizeBoard,
  type ConversationFilters,
  type LaneId,
} from "@/lib/design";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { subscribeConversationRealtime } from "@/lib/whatsapp/realtime";
import { mergeConversationMessages } from "@/lib/whatsapp/merge-conversation-messages";
import { markConversationRead } from "@/lib/whatsapp/mark-conversation-read";
import {
  classifySendResponse,
  createOptimisticOutboundMessage,
  findPersistedOutbound,
  newIdempotencyKey,
  withoutOptimistic,
} from "@/lib/whatsapp/outbound-delivery";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATIONS_STORAGE_KEY,
  createSeenMessageTracker,
  evaluateInboundNotification,
  formatDocumentTitleWithUnread,
  formatNotificationBody,
  getBrowserNotificationPermission,
  loadNotificationPreferences,
  parseNotificationPreferences,
  playNotificationChime,
  requestBrowserNotificationPermission,
  saveNotificationPreferences,
  showDesktopNotification,
  type BrowserNotificationPermission,
  type NotificationPreferences,
} from "@/lib/notifications";
import { Button } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/inputs";
import { Alert, Toast, type ToastData } from "@/components/ui/feedback";
import { Dialog } from "@/components/ui/overlay";
import { CheckIcon, CopyIcon, PhoneIcon, SmartphoneIcon } from "@/components/ui/icons";
import { AppSidebar } from "./app-sidebar";
import { TopBar } from "./top-bar";
import { ConversationDock } from "./conversation-dock";
import { ConversationBoard } from "./conversation-board";
import { ForwardMessageDialog } from "./forward-message-dialog";
import { ConversationPanel } from "./conversation-panel";
import { CustomerInfoPanel } from "./customer-info-panel";
import { ConnectionsPanel } from "./connections-panel";
import { TagManager } from "./tag-manager";
import { QuickReplyManager } from "./quick-reply-manager";

interface DashboardShellProps {
  data: DashboardData;
  initialConversationId: string | null;
}

interface PageState {
  hasMore: boolean;
  before: string | null;
  beforeId: string | null;
}

const PAGE_SIZE = 50;

/** Polling curto para o envio 202 (persist_pending/ambiguous) convergir. */
const PERSIST_POLL_INTERVAL_MS = 2_500;
const PERSIST_POLL_TIMEOUT_MS = 60_000;

export function canonicalPhoneDigits(rawPhone: string): string {
  const trimmed = rawPhone.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (!trimmed.startsWith("+") && digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }
  if (!trimmed.startsWith("+") && (digits.length === 10 || digits.length === 11)) {
    return `55${digits}`;
  }
  return digits;
}

function areBrazilianMobileVariants(a: string, b: string): boolean {
  if (!a.startsWith("55") || !b.startsWith("55")) return false;
  const [longer, shorter] = a.length >= b.length ? [a, b] : [b, a];
  if (longer.length !== 13 || shorter.length !== 12) return false;
  return (
    longer.slice(0, 4) === shorter.slice(0, 4) &&
    longer[4] === "9" &&
    longer.slice(5) === shorter.slice(4)
  );
}

export function findConnectionForPhone<T extends Pick<ConnectionOverview, "phone_number">>(
  connections: readonly T[],
  rawPhone: string,
): T | undefined {
  const target = canonicalPhoneDigits(rawPhone);
  if (!target) return undefined;
  return connections.find((item) => {
    const candidate = canonicalPhoneDigits(item.phone_number);
    return candidate === target || areBrazilianMobileVariants(candidate, target);
  });
}

/**
 * Decide se o pareamento automático deve enviar `forceReset: true`.
 *
 * Preserva SEMPRE:
 * - conexões inexistentes ou não encontradas (`false`);
 * - sessões já conectadas (`connection_status === "connected"` ou `service_connected === true`);
 * - sessões registradas válidas (`service_registered === true`, mesmo desconectadas ou em erro);
 * - estados desconhecidos (`service_registered === null`, ex.: serviço temporariamente indisponível).
 *
 * Só retorna `true` quando o serviço confirma explicitamente que a conexão
 * ainda NÃO possui sessão registrada (`service_registered === false`).
 */
export function shouldAutoForceResetPairing(
  connection:
    | Pick<ConnectionOverview, "connection_status" | "service_connected" | "service_registered">
    | null
    | undefined,
): boolean {
  if (!connection) return false;
  if (connection.connection_status === "connected" || connection.service_connected === true) {
    return false;
  }
  return connection.service_registered === false;
}

export function DashboardShell({ data, initialConversationId }: DashboardShellProps) {
  const router = useRouter();

  // Estado sincronizado com o servidor (router.refresh após escritas).
  const [conversations, setConversations] = useState(data.conversations);
  const [tags, setTags] = useState(data.tags);
  const [quickReplies, setQuickReplies] = useState(data.quickReplies);
  const [connections, setConnections] = useState(data.connections);
  const [serviceAvailable, setServiceAvailable] = useState(data.serviceAvailable);

  const [filters, setFilters] = useState<ConversationFilters>(DEFAULT_FILTERS);
  const [mobileLane, setMobileLane] = useState<LaneId>("unread");
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [openChatIds, setOpenChatIds] = useState<string[]>(
    initialConversationId ? [initialConversationId] : [],
  );
  const [minimizedChatIds, setMinimizedChatIds] = useState<string[]>([]);
  const [splitMode, setSplitMode] = useState(false);
  const [messagesCache, setMessagesCache] = useState<Record<string, Message[]>>({});
  const [pageState, setPageState] = useState<Record<string, PageState>>({});
  const [loadingById, setLoadingById] = useState<Record<string, boolean>>(
    initialConversationId ? { [initialConversationId]: true } : {},
  );
  const [loadingOlderById, setLoadingOlderById] = useState<Record<string, boolean>>({});
  const [errorsById, setErrorsById] = useState<Record<string, string | null>>({});
  const [infoOpen, setInfoOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Diálogos.
  const [pairingOpen, setPairingOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);

  // Pareamento direto (1 passo: digitar número -> gerar código -> inserir no celular).
  const [pairedConnectionId, setPairedConnectionId] = useState<string>("");
  const [pairingConnected, setPairingConnected] = useState(false);
  const [phone, setPhone] = useState("");
  const [accountType, setAccountType] = useState<"business" | "personal">("business");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingTtl, setPairingTtl] = useState(60);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(0);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);

  // Notificações fora da tela (estilo WhatsApp Web) com persistência em localStorage.
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences>(
    DEFAULT_NOTIFICATION_PREFERENCES,
  );
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationPermission>("default");
  const [toast, setToast] = useState<ToastData | null>(null);

  const notificationPrefsRef = useRef(notificationPreferences);
  const notificationPermRef = useRef<BrowserNotificationPermission>(notificationPermission);
  const conversationsRef = useRef(conversations);
  const displayedChatIdsRef = useRef<string[]>([]);
  const handleSelectRef = useRef<(id: string) => void>(() => undefined);
  const seenMessagesRef = useRef(createSeenMessageTracker(500));
  const lastNotifiedByConvRef = useRef<Record<string, number>>({});
  const activeOsNotificationsRef = useRef<Map<string, Notification>>(new Map());
  const prevUnreadSnapshotRef = useRef<Record<string, number> | null>(null);

  useEffect(() => {
    notificationPrefsRef.current = notificationPreferences;
  }, [notificationPreferences]);
  useEffect(() => {
    notificationPermRef.current = notificationPermission;
  }, [notificationPermission]);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  // Carrega preferências salvas e sincroniza entre abas + permissão nativa do navegador.
  useEffect(() => {
    setNotificationPreferences(loadNotificationPreferences());
    setNotificationPermission(getBrowserNotificationPermission());

    const syncPermission = () => {
      setNotificationPermission(getBrowserNotificationPermission());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === NOTIFICATIONS_STORAGE_KEY) {
        setNotificationPreferences(parseNotificationPreferences(event.newValue));
      }
    };

    window.addEventListener("focus", syncPermission);
    document.addEventListener("visibilitychange", syncPermission);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", syncPermission);
      document.removeEventListener("visibilitychange", syncPermission);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const handleNotificationPreferencesChange = useCallback((next: NotificationPreferences) => {
    setNotificationPreferences(next);
    saveNotificationPreferences(next);
    if (!next.enabled) {
      activeOsNotificationsRef.current.forEach((item) => item.close());
      activeOsNotificationsRef.current.clear();
    }
  }, []);

  const handleRequestNotificationPermission = useCallback(async () => {
    const result = await requestBrowserNotificationPermission();
    setNotificationPermission(result);
    return result;
  }, []);

  useEffect(() => {
    setConversations(data.conversations);
    setTags(data.tags);
    setQuickReplies(data.quickReplies);
    setConnections(data.connections);
    setServiceAvailable(data.serviceAvailable);
  }, [data.conversations, data.tags, data.quickReplies, data.connections, data.serviceAvailable]);

  // Desativa modo dividido automaticamente quando restar menos de 2 conversas abertas.
  useEffect(() => {
    if (openChatIds.length < 2 && splitMode) {
      setSplitMode(false);
    }
  }, [openChatIds.length, splitMode]);

  const markRead = useCallback(
    async (id: string) => {
      if (data.mode !== "supabase") return;
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === id && conversation.unread_count !== 0
            ? { ...conversation, unread_count: 0 }
            : conversation,
        ),
      );
      try {
        const unreadCount = await markConversationRead(id);
        setConversations((previous) =>
          previous.map((conversation) =>
            conversation.id === id
              ? { ...conversation, unread_count: unreadCount }
              : conversation,
          ),
        );
      } catch {
        router.refresh();
      }
    },
    [data.mode, router],
  );

  const messagesRef = useRef(messagesCache);
  const pageRef = useRef(pageState);
  useEffect(() => {
    messagesRef.current = messagesCache;
  }, [messagesCache]);
  useEffect(() => {
    pageRef.current = pageState;
  }, [pageState]);

  const fetchMessages = useCallback(
    async (id: string, options: { force?: boolean; older?: boolean } = {}) => {
      const { force = false, older = false } = options;
      if (!older && !force && messagesRef.current[id]) return;
      if (older && !pageRef.current[id]?.hasMore) return;

      if (older) setLoadingOlderById((previous) => ({ ...previous, [id]: true }));
      else setLoadingById((previous) => ({ ...previous, [id]: true }));
      setErrorsById((previous) => ({ ...previous, [id]: null }));
      try {
        const cursor = older ? pageRef.current[id] : null;
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (cursor?.before) {
          params.set("before", cursor.before);
          if (cursor.beforeId) params.set("beforeId", cursor.beforeId);
        }
        const response = await fetch(`/api/conversations/${id}/messages?${params.toString()}`, {
          cache: "no-store",
        });
        const body = (await response.json().catch(() => ({}))) as {
          messages?: Message[];
          hasMore?: boolean;
          nextBefore?: string | null;
          nextBeforeId?: string | null;
          error?: string;
        };
        if (!response.ok) throw new Error(body.error ?? "Erro ao carregar mensagens.");

        const incoming = body.messages ?? [];
        const incomingBefore = body.nextBefore ?? incoming[0]?.sent_at ?? null;
        const incomingBeforeId = body.nextBeforeId ?? incoming[0]?.id ?? null;
        setMessagesCache((previous) => ({
          ...previous,
          [id]: mergeConversationMessages(previous[id] ?? [], incoming),
        }));
        setPageState((previous) => {
          const existing = previous[id];
          if (!older && existing) {
            const existingTs = existing.before ? Date.parse(existing.before) : Number.NaN;
            const incomingTs = incomingBefore ? Date.parse(incomingBefore) : Number.NaN;
            if (
              (!Number.isNaN(existingTs) && !Number.isNaN(incomingTs) && existingTs < incomingTs) ||
              (existing.before === incomingBefore && existing.hasMore === false)
            ) {
              return previous;
            }
          }
          return {
            ...previous,
            [id]: {
              hasMore: body.hasMore === true,
              before: incomingBefore,
              beforeId: incomingBeforeId,
            },
          };
        });
      } catch (err) {
        setErrorsById((previous) => ({
          ...previous,
          [id]: err instanceof Error ? err.message : "Erro desconhecido.",
        }));
      } finally {
        setLoadingById((previous) => ({ ...previous, [id]: false }));
        setLoadingOlderById((previous) => ({ ...previous, [id]: false }));
      }
    },
    [],
  );

  const refreshTimer = useRef<number | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== null) return;
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      router.refresh();
    }, 180);
  }, [router]);

  useEffect(
    () => () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!initialConversationId) return;
    void fetchMessages(initialConversationId);
    void markRead(initialConversationId);
  }, [initialConversationId, fetchMessages, markRead]);

  const notifyInboundMessage = useCallback(
    (message: Pick<Message, "id" | "conversation_id" | "direction" | "source" | "content" | "message_type" | "sender_name">) => {
      if (!seenMessagesRef.current.markIfNew(message.id)) return;

      const isOutOfScreen =
        typeof document !== "undefined" &&
        (document.visibilityState === "hidden" || !document.hasFocus());

      const decision = evaluateInboundNotification({
        preferences: notificationPrefsRef.current,
        permission: notificationPermRef.current,
        message,
        isOutOfScreen,
        visibleConversationIds: displayedChatIdsRef.current,
      });

      if (!decision.shouldPlaySound && !decision.shouldShowDesktop) return;

      lastNotifiedByConvRef.current[message.conversation_id] = Date.now();

      if (decision.shouldPlaySound) {
        playNotificationChime();
      }

      if (decision.shouldShowDesktop) {
        const conv = conversationsRef.current.find((item) => item.id === message.conversation_id);
        const title =
          conv?.customer_name ||
          message.sender_name ||
          (conv?.customer_phone ? prettyPhone(conv.customer_phone) : "Nova mensagem no WhatsApp");
        const body = formatNotificationBody({
          content: message.content,
          messageType: message.message_type,
          showPreview: notificationPrefsRef.current.showPreview,
        });

        const osNotification = showDesktopNotification({
          title,
          body,
          tag: `cc-conv-${message.conversation_id}`,
          onClick: () => {
            handleSelectRef.current(message.conversation_id);
          },
        });
        if (osNotification) {
          activeOsNotificationsRef.current.set(message.conversation_id, osNotification);
        }
      }
    },
    [],
  );

  // Cada chat aberto mantém sua própria assinatura Realtime e fallback.
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;
    const activeIds = openChatIds.filter((id) => !minimizedChatIds.includes(id));
    const cleanups = activeIds.map((id) => {
      const unsubscribe = subscribeConversationRealtime(
        supabase,
        id,
        (message) => {
          setMessagesCache((previous) => ({
            ...previous,
            [id]: mergeConversationMessages(previous[id] ?? [], [message]),
          }));
          if (message.direction === "inbound") {
            notifyInboundMessage(message);
            const isHidden =
              typeof document !== "undefined" && document.visibilityState === "hidden";
            if (!isHidden) {
              void markRead(id);
            }
          }
          scheduleRefresh();
        },
        (updatedMessage) => {
          setMessagesCache((previous) => ({
            ...previous,
            [id]: mergeConversationMessages(previous[id] ?? [], [updatedMessage]),
          }));
        },
      );
      const timer = window.setInterval(() => void fetchMessages(id, { force: true }), 20_000);
      return () => {
        unsubscribe();
        window.clearInterval(timer);
      };
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [data.mode, openChatIds, minimizedChatIds, scheduleRefresh, fetchMessages, markRead, notifyInboundMessage]);

  // Lista lateral sempre atualizada (mensagens, não lidas, etiquetas) + captura global de novas mensagens.
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;

    const channel = supabase
      .channel("dashboard:conversations")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, () => {
        scheduleRefresh();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
        if (payload.eventType === "INSERT" && payload.new) {
          const incoming = payload.new as Partial<Message>;
          if (incoming.id && incoming.conversation_id && incoming.direction === "inbound") {
            notifyInboundMessage({
              id: incoming.id,
              conversation_id: incoming.conversation_id,
              direction: incoming.direction,
              source: incoming.source ?? null,
              content: incoming.content ?? null,
              message_type: incoming.message_type ?? "text",
              sender_name: incoming.sender_name ?? null,
            });
          }
        }
        scheduleRefresh();
      })
      // O worker de perfis preenche nomes/avatars ASSINCRONAMENTE após a
      // chegada do histórico (migration 0033 publica `customers` no Realtime).
      // Sem este listener, a lista só atualizaria no poll de 20s.
      .on("postgres_changes", { event: "*", schema: "public", table: "customers" }, () => {
        scheduleRefresh();
      })
      .subscribe();

    const connectionChannel = supabase
      .channel("dashboard:whatsapp-connections")
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_connections" }, () => {
        router.refresh();
      })
      .subscribe();

    const fallbackTimer = window.setInterval(() => scheduleRefresh(), 20_000);
    return () => {
      void supabase.removeChannel(channel);
      void supabase.removeChannel(connectionChannel);
      window.clearInterval(fallbackTimer);
    };
  }, [data.mode, scheduleRefresh, router, notifyInboundMessage]);

  useEffect(() => {
    if (!pairingExpiresAt) {
      setPairingSecondsLeft(0);
      return;
    }
    const update = () =>
      setPairingSecondsLeft(Math.max(0, Math.ceil((pairingExpiresAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [pairingExpiresAt]);

  // Escape fecha o painel do contato e a navegação móvel; Ctrl/Cmd + I alterna o painel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "i" && selectedId) {
        event.preventDefault();
        setInfoOpen((open) => !open);
        return;
      }
      if (event.key === "Escape" && (infoOpen || mobileNavOpen)) {
        setInfoOpen(false);
        setMobileNavOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [infoOpen, mobileNavOpen, selectedId]);

  const handleSelect = useCallback(
    (id: string) => {
      const existingNotification = activeOsNotificationsRef.current.get(id);
      if (existingNotification) {
        existingNotification.close();
        activeOsNotificationsRef.current.delete(id);
      }
      setSelectedId(id);
      setOpenChatIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
      setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
      setMobileNavOpen(false);
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead],
  );

  useEffect(() => {
    handleSelectRef.current = handleSelect;
  }, [handleSelect]);

  const restoreChat = useCallback(
    (id: string) => {
      setSelectedId(id);
      setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead],
  );

  const closeChat = useCallback(
    (id: string) => {
      const remaining = openChatIds.filter((item) => item !== id);
      setOpenChatIds(remaining);
      setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
      const remainingVisible = remaining.filter((item) => !minimizedChatIds.includes(item));
      setSelectedId((current) =>
        current === id ? (remainingVisible[remainingVisible.length - 1] ?? null) : current,
      );
      setInfoOpen(false);
    },
    [openChatIds, minimizedChatIds],
  );

  // Recolher para o dock: mantém a aba aberta, tira do foco ativo (volta ao Quadro ou à outra aba dividida).
  const minimizeChat = useCallback(
    (id: string) => {
      setMinimizedChatIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
      if (splitMode) {
        const other = openChatIds.find((item) => item !== id);
        setSelectedId(other ?? null);
        setSplitMode(false);
      } else {
        setSelectedId((current) => (current === id ? null : current));
      }
      setInfoOpen(false);
    },
    [openChatIds, splitMode],
  );

  /**
   * Aguarda a linha real do envio aceito com 202 (persist_pending/ambiguous)
   * aparecer, casando pelo external_message_id devolvido pelo serviço. A
   * bolha otimista some quando a linha chega (polling ou Realtime); o
   * timeout é apenas cortesia — o outbox garante consistência eventual e o
   * usuário NUNCA é convidado a reenviar nesses estados.
   */
  const waitForPersistedOutbound = useCallback(
    async (conversationId: string, idempotencyKey: string, externalMessageId: string | null) => {
      if (!externalMessageId) return;
      const deadline = Date.now() + PERSIST_POLL_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, PERSIST_POLL_INTERVAL_MS));
        await fetchMessages(conversationId, { force: true });
        const persisted = findPersistedOutbound(
          messagesRef.current[conversationId] ?? [],
          externalMessageId,
        );
        if (persisted) {
          setMessagesCache((previous) => ({
            ...previous,
            [conversationId]: withoutOptimistic(previous[conversationId] ?? [], idempotencyKey),
          }));
          return;
        }
      }
    },
    [fetchMessages],
  );

  const handleSendMessage = useCallback(
    async (conversationId: string, text: string) => {
      // Uma chave por ação do operador: retry da MESMA chamada nunca
      // dispara mensagem duplicada (o serviço deduplica pelo outbox).
      const idempotencyKey = newIdempotencyKey();
      const response = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, idempotencyKey }),
        cache: "no-store",
      });
      const body = (await response.json().catch(() => ({}))) as {
        accepted?: unknown;
        messageId?: unknown;
        outboxId?: unknown;
        deliveryStatus?: unknown;
        deduplicated?: unknown;
        error?: unknown;
      };
      const outcome = classifySendResponse(response.status, body);
      if (!outcome.ok) {
        // Falha REAL (nada foi disparado ou requisição inválida): o erro
        // específico do serviço chega aqui e o composer permite nova tentativa.
        throw new Error(outcome.error ?? "Não foi possível confirmar o envio.");
      }

      if (outcome.deliveryStatus === "completed") {
        await fetchMessages(conversationId, { force: true });
        router.refresh();
        return;
      }

      // 202: a mensagem FOI aceita e disparada; a gravação fica a cargo do
      // worker de reconciliação. Bolha otimista + polling curto até a linha
      // real chegar — sem "falha no envio" e sem CTA de reenvio.
      const optimistic = createOptimisticOutboundMessage({
        conversationId,
        idempotencyKey,
        text,
      });
      setMessagesCache((previous) => ({
        ...previous,
        [conversationId]: mergeConversationMessages(previous[conversationId] ?? [], [optimistic]),
      }));
      await waitForPersistedOutbound(conversationId, idempotencyKey, outcome.messageId);
      router.refresh();
    },
    [fetchMessages, router, waitForPersistedOutbound],
  );

  const handleSendMedia = useCallback(
    async (
      conversationId: string,
      file: File,
      caption: string,
      ptt: boolean,
      requestId: string,
      onProgress: (progress: number) => void,
    ): Promise<string | null> => {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("caption", caption);
      formData.set("ptt", ptt ? "true" : "false");
      formData.set("requestId", requestId);

      const { ok, result } = await new Promise<{
        ok: boolean;
        result: { accepted?: boolean; mediaStored?: boolean; error?: string };
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/conversations/${conversationId}/media`);
        xhr.timeout = 95_000;
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
          }
        };
        xhr.onload = () => {
          let parsed: { accepted?: boolean; mediaStored?: boolean; error?: string } = {};
          try {
            parsed = JSON.parse(xhr.responseText || "{}");
          } catch {
            parsed = {};
          }
          resolve({ ok: xhr.status >= 200 && xhr.status < 300, result: parsed });
        };
        xhr.onerror = () => reject(new Error("Não foi possível confirmar o envio do arquivo."));
        xhr.ontimeout = () =>
          reject(
            new Error(
              "O envio demorou além do esperado. Confira a conversa antes de tentar novamente.",
            ),
          );
        xhr.send(formData);
      });

      if (!ok || result.accepted !== true) {
        throw new Error(result.error || "Não foi possível confirmar o envio do arquivo.");
      }

      await fetchMessages(conversationId, { force: true });
      router.refresh();

      if (result.mediaStored !== true) {
        return "O arquivo foi entregue no WhatsApp, mas a cópia no painel ficou pendente. Reenvie para arquivar sem duplicar a entrega.";
      }
      return null;
    },
    [fetchMessages, router],
  );

  const [forwardingState, setForwardingState] = useState<{
    conversationId: string;
    message: Message;
  } | null>(null);

  const handleForwardMessage = useCallback(
    async (targetConversationId: string, requestId: string) => {
      if (!forwardingState) return;
      const response = await fetch(
        `/api/conversations/${forwardingState.conversationId}/messages/${forwardingState.message.id}/forward`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ targetConversationId, requestId }),
          cache: "no-store",
        },
      );
      const result = (await response.json().catch(() => ({}))) as {
        accepted?: boolean;
        error?: string;
      };
      if (!response.ok || result.accepted !== true) {
        throw new Error(result.error || "Não foi possível confirmar o encaminhamento.");
      }

      if (messagesRef.current[targetConversationId]) {
        await fetchMessages(targetConversationId, { force: true });
      }
      router.refresh();

      const targetConv = conversations.find((item) => item.id === targetConversationId);
      setToast({
        id: `forwarded-${requestId}`,
        tone: "success",
        message: targetConv
          ? `Mensagem encaminhada para ${targetConv.customer_name}.`
          : "Mensagem encaminhada com sucesso.",
      });
    },
    [conversations, fetchMessages, forwardingState, router],
  );

  const handleLogout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      if (supabase) await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }, [router]);

  const refreshConnectionsLive = useCallback(async () => {
    if (data.mode !== "supabase" || !data.isAdmin) return null;
    try {
      const response = await fetch("/api/whatsapp/connections", { cache: "no-store" });
      if (!response.ok) return null;
      const payload = (await response.json().catch(() => null)) as {
        connections?: ConnectionOverview[];
        serviceAvailable?: boolean;
      } | null;
      if (!payload || !Array.isArray(payload.connections)) return null;
      setConnections(payload.connections);
      if (typeof payload.serviceAvailable === "boolean") {
        setServiceAvailable(payload.serviceAvailable);
      }
      return payload.connections;
    } catch {
      return null;
    }
  }, [data.mode, data.isAdmin]);

  // Monitora automaticamente a conclusão do pareamento enquanto o código está aberto na tela.
  useEffect(() => {
    if (!pairingOpen || !pairedConnectionId || pairingConnected || data.mode !== "supabase") {
      return;
    }

    const checkConnected = (list: ConnectionOverview[]) => {
      const target = list.find((item) => item.id === pairedConnectionId);
      if (target && (target.connection_status === "connected" || target.service_connected === true)) {
        setPairingConnected(true);
        setPairingExpiresAt(null);
        setToast({
          id: `paired-${target.id}`,
          tone: "success",
          message: `WhatsApp ${prettyPhone(target.phone_number)} conectado com sucesso.`,
        });
        router.refresh();
        return true;
      }
      return false;
    };

    if (checkConnected(connections)) return;

    const timer = window.setInterval(() => {
      void refreshConnectionsLive().then((latest) => {
        if (latest) checkConnected(latest);
      });
    }, 2500);

    return () => window.clearInterval(timer);
  }, [
    pairingOpen,
    pairedConnectionId,
    pairingConnected,
    connections,
    data.mode,
    refreshConnectionsLive,
    router,
  ]);

  // Sincroniza estado ao vivo ao abrir o painel de conexões.
  useEffect(() => {
    if (!connectionsOpen) return;
    void refreshConnectionsLive();
  }, [connectionsOpen, refreshConnectionsLive]);

  const openPairing = useCallback((connection?: ConnectionOverview) => {
    setPairedConnectionId("");
    setPairingConnected(false);
    setPhone(connection ? prettyPhone(connection.phone_number) : "");
    setAccountType(connection?.account_type ?? "business");
    setPairingCode(null);
    setPairingExpiresAt(null);
    setPairingError(null);
    setCodeCopied(false);
    setPairingOpen(true);
  }, []);

  const requestPairingCode = async (overrideForceReset?: boolean) => {
    setPairingLoading(true);
    setPairingError(null);
    setPairingConnected(false);
    setPairingCode(null);
    setPairingExpiresAt(null);
    try {
      const existing = findConnectionForPhone(connections, phone);
      const forceReset = overrideForceReset ?? shouldAutoForceResetPairing(existing);

      const response = await fetch("/api/whatsapp/pairing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          phone,
          accountType,
          ...(forceReset ? { forceReset: true } : {}),
        }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        code?: string;
        error?: string;
        expiresInSeconds?: number;
        connectionId?: string;
      };
      if (!response.ok || !result.code) {
        throw new Error(result.error || "Não foi possível gerar o código.");
      }
      setPairingCode(result.code);
      const expires = typeof result.expiresInSeconds === "number" ? result.expiresInSeconds : 60;
      setPairingTtl(Math.max(1, expires));
      setPairingExpiresAt(Date.now() + Math.max(1, expires) * 1000);
      if (result.connectionId) setPairedConnectionId(result.connectionId);
      void refreshConnectionsLive();
      router.refresh();
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : "Erro ao solicitar o código.");
    } finally {
      setPairingLoading(false);
    }
  };

  const handlePairing = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pairingLoading) return;
    await requestPairingCode();
  };

  const copyCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1800);
    } catch {
      // clipboard indisponível
    }
  };

  const groups = useMemo(() => groupIntoBoard(conversations, filters), [conversations, filters]);
  const summary = useMemo(() => summarizeBoard(conversations), [conversations]);
  const connectionPhones = useMemo(
    () =>
      Array.from(new Set(conversations.map((conversation) => conversation.connection_phone)))
        .filter((item) => Boolean(item))
        .sort(),
    [conversations],
  );
  const connectionAlerts = useMemo(
    () => connections.filter((connection) => connection.connection_status === "error").length,
    [connections],
  );

  // Todas as conversas abertas vivem no dock (sem cartão flutuante de minimizada).
  const openConversations = useMemo(
    () =>
      openChatIds
        .map((id) => conversations.find((conv) => conv.id === id))
        .filter((conv): conv is NonNullable<typeof conv> => Boolean(conv)),
    [openChatIds, conversations],
  );

  const selectedConversation =
    conversations.find((conversation) => conversation.id === selectedId) ?? null;

  // No modo dividido, exibe no máximo 2 conversas: a imediatamente anterior no dock e a ativa.
  const secondarySplitId = useMemo(() => {
    if (!splitMode || !selectedId || openChatIds.length < 2) return null;
    const activeIdx = openChatIds.indexOf(selectedId);
    if (activeIdx > 0) return openChatIds[activeIdx - 1];
    return openChatIds[1] ?? null;
  }, [splitMode, selectedId, openChatIds]);

  const displayedChatIds = useMemo(() => {
    if (!selectedId) return [];
    if (splitMode && secondarySplitId && secondarySplitId !== selectedId) {
      const firstIdx = openChatIds.indexOf(secondarySplitId);
      const secondIdx = openChatIds.indexOf(selectedId);
      return firstIdx < secondIdx
        ? [secondarySplitId, selectedId]
        : [selectedId, secondarySplitId];
    }
    return [selectedId];
  }, [selectedId, splitMode, secondarySplitId, openChatIds]);

  useEffect(() => {
    displayedChatIdsRef.current = displayedChatIds;
  }, [displayedChatIds]);

  // Ao voltar para a aba/janela, fecha notificações da conversa em foco e marca como lida.
  useEffect(() => {
    const syncFocusedConversation = () => {
      if (document.visibilityState !== "visible" || !selectedId) return;
      const existing = activeOsNotificationsRef.current.get(selectedId);
      if (existing) {
        existing.close();
        activeOsNotificationsRef.current.delete(selectedId);
      }
      const current = conversationsRef.current.find((item) => item.id === selectedId);
      if (current && current.unread_count > 0) {
        void markRead(selectedId);
      }
    };
    window.addEventListener("focus", syncFocusedConversation);
    document.addEventListener("visibilitychange", syncFocusedConversation);
    return () => {
      window.removeEventListener("focus", syncFocusedConversation);
      document.removeEventListener("visibilitychange", syncFocusedConversation);
    };
  }, [selectedId, markRead]);

  // Fallback por delta de unread_count (caso o WebSocket reconecte e a atualização venha via polling).
  useEffect(() => {
    const prevSnapshot = prevUnreadSnapshotRef.current;
    const nextSnapshot: Record<string, number> = {};
    for (const conv of conversations) {
      nextSnapshot[conv.id] = conv.unread_count;
      if (prevSnapshot !== null) {
        const prevCount = prevSnapshot[conv.id] ?? 0;
        const recentRealtime = Date.now() - (lastNotifiedByConvRef.current[conv.id] ?? 0) < 4000;
        if (conv.unread_count > prevCount && !recentRealtime) {
          notifyInboundMessage({
            id: `poll-${conv.id}-${conv.last_message_at ?? conv.unread_count}`,
            conversation_id: conv.id,
            direction: "inbound",
            source: "live",
            content: conv.last_message_content,
            message_type: conv.last_message_type ?? "text",
            sender_name: conv.customer_name,
          });
        }
      }
    }
    prevUnreadSnapshotRef.current = nextSnapshot;
  }, [conversations, notifyInboundMessage]);

  // Contador "(N) Customer Conversations" no título da aba do navegador (estilo WhatsApp Web).
  useEffect(() => {
    document.title = formatDocumentTitleWithUnread(
      summary.unreadMessages,
      notificationPreferences.enabled,
    );
  }, [summary.unreadMessages, notificationPreferences.enabled]);

  const handleTestNotification = useCallback(() => {
    if (!notificationPreferences.enabled) return;
    if (notificationPreferences.sound) {
      playNotificationChime();
    }
    const desktopSent =
      notificationPreferences.desktop && notificationPermission === "granted"
        ? showDesktopNotification({
            title: "Customer Conversations · Teste",
            body: notificationPreferences.showPreview
              ? "As notificações fora da tela estão ativas neste navegador."
              : "Nova mensagem recebida",
            tag: "cc-test-notification",
          })
        : null;

    setToast({
      id: String(Date.now()),
      tone: "success",
      message: desktopSent
        ? "Alerta de teste enviado para a área de trabalho."
        : notificationPreferences.sound
          ? "Toque de teste reproduzido (permita alertas no navegador para janela fora da tela)."
          : "Notificações ativas.",
    });
  }, [notificationPreferences, notificationPermission]);

  useEffect(() => {
    if (secondarySplitId) {
      void fetchMessages(secondarySplitId);
    }
  }, [secondarySplitId, fetchMessages]);

  const sidebarProps = {
    mode: data.mode,
    isAdmin: data.isAdmin,
    userEmail: data.userEmail,
    onOpenConnections: () => setConnectionsOpen(true),
    onOpenTags: () => setTagsOpen(true),
    onOpenQuickReplies: () => setQuickRepliesOpen(true),
    onLogout: () => void handleLogout(),
    connectionAlerts,
  };

  const handleTagsChanged = useCallback(
    (conversationId: string, tagIds: string[]) => {
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === conversationId ? { ...conversation, tag_ids: tagIds } : conversation,
        ),
      );
      router.refresh();
    },
    [router],
  );

  const handleToggleSplit = useCallback(() => {
    setSplitMode((prev) => {
      const next = !prev;
      if (next && !selectedId && openChatIds.length >= 2) {
        const last = openChatIds[openChatIds.length - 1];
        setSelectedId(last);
        setMinimizedChatIds((items) => items.filter((id) => id !== last));
      }
      return next;
    });
  }, [selectedId, openChatIds]);

  const showInfoPanel = Boolean(selectedConversation && infoOpen);
  // Desktop >= 1200px fora do modo dividido: painel de 360px empurra o conteúdo sem overlay.
  const desktopPushPanel = !splitMode;

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-bg">
      {/* Sidebar de atalhos congelada (desktop) */}
      <AppSidebar {...sidebarProps} variant="rail" className="hidden lg:flex" />

      {/* Gaveta de navegação móvel (mantida igual ao comportamento original) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
        >
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-[4px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <div className="relative flex h-full">
            <AppSidebar {...sidebarProps} variant="drawer" className="w-[16rem] shadow-e3" />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          summary={summary}
          filters={filters}
          onFiltersChange={setFilters}
          sellers={data.sellers}
          connectionPhones={connectionPhones}
          tags={tags}
          mode={data.mode}
          notificationPreferences={notificationPreferences}
          notificationPermission={notificationPermission}
          onNotificationPreferencesChange={handleNotificationPreferencesChange}
          onRequestNotificationPermission={handleRequestNotificationPermission}
          onTestNotification={handleTestNotification}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onClearFilters={() => setFilters(DEFAULT_FILTERS)}
        />

        <ConversationDock
          openConversations={openConversations}
          activeId={selectedId}
          secondarySplitId={secondarySplitId}
          splitMode={splitMode}
          canSplit={openChatIds.length >= 2}
          onSelectBoard={() => {
            setSelectedId(null);
            setInfoOpen(false);
          }}
          onSelectConversation={(id) => {
            if (minimizedChatIds.includes(id)) restoreChat(id);
            else handleSelect(id);
          }}
          onCloseConversation={closeChat}
          onToggleSplit={handleToggleSplit}
        />

        <main className="relative z-0 flex min-h-0 flex-1 overflow-hidden">
          {selectedId === null ? (
            <div
              id="workspace-panel-board"
              role="tabpanel"
              aria-labelledby="dock-tab-board"
              className="min-h-0 min-w-0 flex-1"
            >
              <ConversationBoard
                groups={groups}
                tags={tags}
                selectedId={selectedId}
                onSelect={handleSelect}
                onOpenContactInfo={(id) => {
                  setSelectedId(id);
                  setOpenChatIds((previous) =>
                    previous.includes(id) ? previous : [...previous, id],
                  );
                  setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
                  setMobileNavOpen(false);
                  setInfoOpen(true);
                  void fetchMessages(id);
                }}
                mobileLane={mobileLane}
                onMobileLaneChange={setMobileLane}
              />
            </div>
          ) : (
            <div
              className={cn(
                "grid min-h-0 min-w-0 flex-1",
                desktopPushPanel &&
                  "xl:transition-[grid-template-columns] xl:duration-[320ms] xl:ease-emphasized",
                desktopPushPanel
                  ? showInfoPanel
                    ? "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px]"
                    : "grid-cols-1 xl:grid-cols-[minmax(0,1fr)_0px]"
                  : "grid-cols-1",
              )}
            >
              <div className="flex min-h-0 min-w-0 overflow-hidden">
                {displayedChatIds.map((chatId, colIndex) => {
                  const conversation = conversations.find((item) => item.id === chatId);
                  if (!conversation) return null;
                  const chatMessages = messagesCache[chatId] ?? [];
                  const chatPage = pageState[chatId];
                  const isActive = chatId === selectedId;
                  const isSplitSecondary = displayedChatIds.length === 2 && !isActive;

                  return (
                    <div
                      key={chatId}
                      id={`workspace-panel-chat-${chatId}`}
                      role="tabpanel"
                      aria-labelledby={`dock-tab-${chatId}`}
                      onMouseDown={() => {
                        if (!isActive) setSelectedId(chatId);
                      }}
                      className={cn(
                        "flex min-h-0 min-w-0 flex-1 flex-col",
                        displayedChatIds.length === 2 && "min-[1100px]:min-w-[440px]",
                        isSplitSecondary && "hidden min-[1100px]:flex",
                        colIndex > 0 && "min-[1100px]:border-l min-[1100px]:border-line",
                      )}
                    >
                      <ConversationPanel
                        active={isActive}
                        conversation={conversation}
                        messages={chatMessages}
                        tags={tags}
                        quickReplies={quickReplies}
                        loading={loadingById[chatId] === true && chatMessages.length === 0}
                        loadingOlder={loadingOlderById[chatId] === true}
                        hasMore={chatPage?.hasMore === true}
                        error={errorsById[chatId] ?? null}
                        mode={data.mode}
                        infoOpen={isActive && infoOpen}
                        splitActive={displayedChatIds.length === 2}
                        canSplit={openChatIds.length >= 2}
                        splitMode={splitMode}
                        onToggleSplit={handleToggleSplit}
                        onBack={() => {
                          setSelectedId(null);
                          setInfoOpen(false);
                        }}
                        onClose={() => closeChat(chatId)}
                        onMinimize={() => minimizeChat(chatId)}
                        onToggleInfo={() => {
                          setSelectedId(chatId);
                          setInfoOpen((open) => (isActive ? !open : true));
                        }}
                        onLoadOlder={() => void fetchMessages(chatId, { older: true })}
                        onRetry={() => void fetchMessages(chatId, { force: true })}
                        onSendMessage={
                          data.mode === "supabase" && data.isAdmin
                            ? (text) => handleSendMessage(chatId, text)
                            : undefined
                        }
                        onSendMedia={
                          data.mode === "supabase" && data.isAdmin
                            ? (file, caption, ptt, requestId, onProgress) =>
                                handleSendMedia(chatId, file, caption, ptt, requestId, onProgress)
                            : undefined
                        }
                        onForwardMessage={
                          data.mode === "supabase" && data.isAdmin
                            ? (message) => setForwardingState({ conversationId: chatId, message })
                            : undefined
                        }
                      />
                    </div>
                  );
                })}
              </div>

              {/* Coluna fixa que empurra o conteúdo no desktop >= 1200px (sem overlay) */}
              {desktopPushPanel && (
                <div
                  id="customer-info-panel-desktop"
                  aria-hidden={!showInfoPanel}
                  className={cn(
                    "hidden min-h-0 overflow-hidden bg-surface xl:block",
                    showInfoPanel ? "w-[360px] border-l border-line" : "w-0 border-l-0",
                  )}
                >
                  {showInfoPanel && selectedConversation && (
                    <div className="h-full w-[360px]">
                      <CustomerInfoPanel
                        conversation={selectedConversation}
                        messages={selectedId ? messagesCache[selectedId] ?? [] : []}
                        mode={data.mode}
                        tags={tags}
                        onTagsChanged={handleTagsChanged}
                        onConversationChanged={() => router.refresh()}
                        onClose={() => setInfoOpen(false)}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Painel do contato como gaveta (768-1199px ou modo dividido) e folha inferior (< 768px) */}
      {showInfoPanel && selectedConversation && (
        <div
          id="customer-info-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Informações do cliente"
          className={cn(
            "fixed inset-0 z-40",
            desktopPushPanel && "xl:hidden",
          )}
        >
          <div
            className="absolute inset-0 bg-overlay md:bg-overlay-soft"
            onClick={() => setInfoOpen(false)}
            aria-hidden="true"
          />
          <div
            className={cn(
              "absolute inset-x-0 bottom-0 flex h-[92dvh] flex-col overflow-hidden max-md:rounded-t-xl border-t border-line bg-surface shadow-e3 animate-sheet-up",
              "md:inset-y-0 md:left-auto md:right-0 md:h-full md:w-[360px] md:rounded-l-xl md:border-l md:border-t-0 md:animate-slide-left",
            )}
          >
            <div className="flex justify-center pt-2.5 md:hidden" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-line-strong" />
            </div>
            <div className="min-h-0 flex-1">
              <CustomerInfoPanel
                conversation={selectedConversation}
                messages={selectedId ? messagesCache[selectedId] ?? [] : []}
                mode={data.mode}
                tags={tags}
                onTagsChanged={handleTagsChanged}
                onConversationChanged={() => router.refresh()}
                onClose={() => setInfoOpen(false)}
              />
            </div>
          </div>
        </div>
      )}

      <ConnectionsPanel
        open={connectionsOpen}
        connections={connections}
        serviceAvailable={serviceAvailable}
        onClose={() => setConnectionsOpen(false)}
        onPair={(connection) => {
          setConnectionsOpen(false);
          openPairing(connection);
        }}
        onNewConnection={() => {
          setConnectionsOpen(false);
          openPairing();
        }}
        onChanged={() => {
          void refreshConnectionsLive();
          router.refresh();
        }}
      />

      <TagManager
        open={tagsOpen}
        organizationId={data.organizationId}
        tags={tags}
        onClose={() => setTagsOpen(false)}
        onChanged={() => router.refresh()}
      />

      <QuickReplyManager
        open={quickRepliesOpen}
        organizationId={data.organizationId}
        quickReplies={quickReplies}
        onClose={() => setQuickRepliesOpen(false)}
        onChanged={() => router.refresh()}
      />

      <Dialog
        open={pairingOpen}
        onClose={() => setPairingOpen(false)}
        title="Conectar WhatsApp"
        description="Digite o número, gere o código e insira no celular para conectar."
        icon={<SmartphoneIcon />}
        size="md"
        footer={
          <>
            <span className="mr-auto max-w-xs text-aux text-ink-3">
              Cada telefone cria ou reutiliza sua sessão automaticamente, sem afetar outros números.
            </span>
            <Button variant="secondary" onClick={() => setPairingOpen(false)}>
              {pairingConnected ? "Concluir" : "Fechar"}
            </Button>
          </>
        }
      >
        {pairingConnected ? (
          <div className="rounded-lg border border-line bg-success-tint p-4">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-success">
                <CheckIcon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body font-semibold text-ink">
                  WhatsApp conectado com sucesso!
                </p>
                <p className="mt-1 text-aux leading-5 text-ink-2">
                  O número <span className="font-semibold tabular-nums text-ink">{phone}</span> já está vinculado e sincronizando as conversas em tempo real.
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setPairingOpen(false)}
                  >
                    Ir para conversas
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openPairing()}
                  >
                    Conectar outro número
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <form onSubmit={handlePairing} className="space-y-4">
              <Field
                label="Número do WhatsApp"
                htmlFor="whatsapp-phone"
                hint="Informe com DDD (ex.: 47 99616-2721). Números brasileiros recebem +55 automaticamente."
              >
                <TextInput
                  id="whatsapp-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  autoFocus
                  maxLength={24}
                  value={phone}
                  onChange={(event) => {
                    const nextPhone = event.target.value.replace(/[^\d+\s().-]/g, "");
                    setPhone(nextPhone);
                    if (pairingCode) {
                      setPairingCode(null);
                      setPairingExpiresAt(null);
                    }
                    if (pairingError) setPairingError(null);
                  }}
                  placeholder="(47) 99616-2721"
                  className="tabular-nums"
                />
              </Field>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-aux text-ink-2">Tipo da conta</span>
                <div
                  role="radiogroup"
                  aria-label="Tipo de conta do WhatsApp"
                  className="inline-flex rounded-control border border-line bg-surface-2 p-0.5"
                >
                  {(
                    [
                      { value: "business", label: "Business" },
                      { value: "personal", label: "Pessoal" },
                    ] as const
                  ).map((item) => {
                    const active = accountType === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setAccountType(item.value)}
                        className={cn(
                          "rounded-control px-3 py-1 text-aux font-medium transition-colors",
                          active
                            ? "bg-surface text-ink shadow-e1"
                            : "text-ink-2 hover:text-ink",
                        )}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                className="w-full"
                loading={pairingLoading}
                disabled={
                  pairingLoading ||
                  phone.replace(/\D/g, "").length < 10 ||
                  phone.replace(/\D/g, "").length > 15
                }
              >
                {pairingLoading
                  ? "Gerando código no WhatsApp…"
                  : pairingCode && pairingSecondsLeft > 0
                    ? "Gerar outro código"
                    : "Gerar código de pareamento"}
              </Button>
            </form>

            {pairingError && (
              <Alert tone="danger" className="mt-4" title="Não foi possível gerar o código">
                {pairingError}
              </Alert>
            )}

            {pairingCode && (
              <div className="mt-4 overflow-hidden rounded-lg border border-primary-border bg-primary-tint">
                <div className="flex items-start justify-between gap-3 px-4 pt-4">
                  <div>
                    <p className="text-body font-semibold text-primary">
                      Código pronto — digite no celular
                    </p>
                    <p className="mt-0.5 text-aux tabular-nums text-ink-2">
                      {pairingSecondsLeft > 0
                        ? `Aguardando confirmação no aparelho · expira em ${String(
                            Math.floor(pairingSecondsLeft / 60),
                          ).padStart(2, "0")}:${String(pairingSecondsLeft % 60).padStart(2, "0")}`
                        : "Código expirado — clique em “Gerar código de pareamento” acima"}
                    </p>
                  </div>
                  <Button
                    variant={codeCopied ? "primary" : "secondary"}
                    size="sm"
                    onClick={() => void copyCode()}
                  >
                    {codeCopied ? <CheckIcon className="h-4 w-4" /> : <CopyIcon className="h-4 w-4" />}
                    {codeCopied ? "Copiado" : "Copiar"}
                  </Button>
                </div>

                <p className="mt-3 select-all px-4 font-mono text-2xl font-semibold tracking-[0.14em] text-ink">
                  {pairingCode}
                </p>

                <div className="mt-3 h-1 w-full bg-surface-2">
                  <div
                    className="h-full bg-primary transition-[width] duration-1000 ease-linear"
                    style={{
                      width: `${Math.max(0, Math.min(100, (pairingSecondsLeft / pairingTtl) * 100))}%`,
                    }}
                  />
                </div>

                <ol className="space-y-1.5 px-4 py-3.5 text-aux leading-5 text-ink-2">
                  <li className="flex gap-2">
                    <span className="font-semibold text-ink">1.</span> Abra o WhatsApp no celular deste número.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-ink">2.</span> Toque em Aparelhos conectados &rarr; Conectar aparelho.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-ink">3.</span> Toque em “Conectar com número de telefone” e insira o código acima.
                  </li>
                </ol>
              </div>
            )}
          </>
        )}

        <p className="mt-4 flex items-center gap-2 text-caption text-ink-3">
          <PhoneIcon className="h-3.5 w-3.5 shrink-0" />
          Assim que você digitar o código no celular, a conexão fica ativa automaticamente.
        </p>
      </Dialog>

      <ForwardMessageDialog
        open={Boolean(forwardingState)}
        message={forwardingState?.message ?? null}
        sourceConversationId={forwardingState?.conversationId ?? null}
        conversations={conversations}
        onClose={() => setForwardingState(null)}
        onConfirm={handleForwardMessage}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
