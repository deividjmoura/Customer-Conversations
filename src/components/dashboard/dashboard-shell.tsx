"use client";

import { inboxUrl, resolveConnectionId } from "@/lib/inbox-scope";
import { createPhoneEventGate, isConnectionInPhoneScope, normalizePhoneScope, type PhoneScope } from "@/lib/phone-scope";
import { mergeHistoryPageState } from "@/lib/whatsapp/history-page-state";
import { useDashboardBackGuard } from "@/lib/navigation/use-dashboard-back-guard";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ConnectionOverview, ConversationSummary, DashboardData, Message } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  DEFAULT_FILTERS,
  groupIntoBoard,
  filterConversations,
  prettyPhone,
  summarizeBoard,
  type ConversationFilters,
  type LaneId,
} from "@/lib/design";
import { createClient } from "@/lib/supabase/client";
import { requestServerLogout } from "@/lib/auth/logout-client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { mergeConversationMessages } from "@/lib/whatsapp/merge-conversation-messages";
import { hasMetadataOnlyConversationUpdate, mergeRealtimeConversationRow, mergeRealtimeMessageSummary, type RealtimeConversationRow } from "@/lib/whatsapp/realtime-inbox";
import { createRealtimeResilienceTracker, type RealtimeHealthState } from "@/lib/whatsapp/realtime-resilience";
import { subscribeConversationRealtime } from "@/lib/whatsapp/realtime";
import { markConversationRead } from "@/lib/whatsapp/mark-conversation-read";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATIONS_STORAGE_KEY,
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
import { CheckIcon, CopyIcon, LogoutIcon, PhoneIcon, SmartphoneIcon } from "@/components/ui/icons";
import { ArrowLeft, Columns3, Settings } from "lucide-react";
import { AppSidebar } from "./app-sidebar";
import { ConversationBoard } from "./conversation-board";
import { ForwardMessageDialog } from "./forward-message-dialog";
import { DeleteMessageDialog } from "./delete-message-dialog";
import { ChatHistory } from "./ChatHistory";
import { SidebarConversations } from "./SidebarConversations";
import { SettingsPage, type WallpaperChoice } from "./SettingsPage";
import { EMPTY_INBOX_PRESENTATION, inboxPresentationKey, loadInboxPresentation, parseInboxPresentation, type InboxPresentation } from "@/lib/inbox-presentation";
import { ContactInfo } from "./ContactInfo";
import { ConnectionsPanel } from "./connections-panel";
import { TagManager } from "./tag-manager";
import { QuickReplyManager } from "./quick-reply-manager";

interface DashboardShellProps {
  data: DashboardData;
  initialConversationId: string | null;
  /** Controlled by the integrating UI; omitted = existing single-connection inbox. */
  phoneScope?: PhoneScope;
}

interface PageState {
  hasMore: boolean;
  before: string | null;
  beforeId: string | null;
}

const PAGE_SIZE = 50;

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

export function DashboardShell({ data, initialConversationId, phoneScope: controlledScope }: DashboardShellProps) {
  const router = useRouter();

  // Estado sincronizado com o servidor (router.refresh após escritas).
  const connectionId = data.selectedConnectionId ?? resolveConnectionId(data.connections);
  const initialPhoneScope = controlledScope ?? data.phoneScope ?? { mode: "single", connectionIds: connectionId ? [connectionId] : [] };
  const [phoneScope, setPhoneScope] = useState<PhoneScope>(() => normalizePhoneScope(initialPhoneScope));
  const authorizedIds = data.connections.map((connection) => connection.id);
  const ownerKey = `${data.organizationId ?? "demo"}:${data.preferenceKey ?? data.userEmail ?? "anonymous"}`;
  const gateRef = useRef<{ owner: string; gate: ReturnType<typeof createPhoneEventGate> } | null>(null);
  if (!gateRef.current || gateRef.current.owner !== ownerKey) {
    gateRef.current?.gate.setActive(false);
    gateRef.current = { owner: ownerKey, gate: createPhoneEventGate({
      scope: phoneScope, authorizedIds,
      storage: typeof window === "undefined" ? undefined : { getItem: (key) => sessionStorage.getItem(key), setItem: (key, value) => sessionStorage.setItem(key, value) },
      storageKey: data.preferenceKey ? `cc-phone-events-v1:${ownerKey}` : undefined,
    }) };
  }
  const eventGate = gateRef.current.gate;
  eventGate.update(phoneScope, authorizedIds); // Synchronous fence, BEFORE effects/async callbacks.
  const scopeVersion = eventGate.token();
  const [switching, setSwitching] = useState(false);
  const [realtimeHealth, setRealtimeHealth] = useState<RealtimeHealthState>("connecting");
  const scopeActive = useRef(true);
  const [conversationRows, setConversations] = useState(data.conversations);
  const conversations = useMemo(
    () => switching ? [] : conversationRows.filter((row) => isConnectionInPhoneScope(phoneScope, row.whatsapp_connection_id, authorizedIds) && Boolean(row.archived_at) === Boolean(data.archived)),
    // scopeVersion includes both the normalized scope and the authorized connection set.
    [conversationRows, eventGate, scopeVersion, data.archived, switching],
  );
  const allowedIds = useRef(new Set(conversations.map((c) => c.id)));
  allowedIds.current = new Set(conversations.map((c) => c.id));
  const canAct = useCallback((id: string) => scopeActive.current && eventGate.isCurrent(scopeVersion) && allowedIds.current.has(id), [eventGate, scopeVersion]);
  const rowConnections = useRef(new Map<string, string>());
  rowConnections.current = new Map(conversations.map((row) => [row.id, row.whatsapp_connection_id]));
  const conversationConnection = useCallback((id: string) => rowConnections.current.get(id) ?? "", []);
  useEffect(() => {
    scopeActive.current = true;
    eventGate.setActive(true);
    return () => { scopeActive.current = false; eventGate.setActive(false); };
  }, [eventGate]);
  const navigateInbox = useCallback((nextId: string, archived = false, conversationId?: string) => {
    if (nextId === connectionId && archived === Boolean(data.archived) && !conversationId) return;
    scopeActive.current = false;
    eventGate.invalidate();
    setSelectedId(null);
    setOpenChatIds([]);
    setMinimizedChatIds([]);
    setSplitMode(false);
    setInfoOpen(false);
    setBoardOpen(false);
    setSwitching(true);
    if (data.preferenceKey) {
      try {
        document.cookie = `${data.preferenceKey}=${encodeURIComponent(nextId)}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
      } catch { /* A blocked preference cookie must not prevent scoped navigation. */ }
    }
    router.push(inboxUrl(nextId, conversationId, archived));
  }, [data.preferenceKey, data.archived, connectionId, router, eventGate]);
  const navigatePhoneScope = useCallback((nextScope: PhoneScope, archived = Boolean(data.archived), conversationId?: string) => {
    const normalized = normalizePhoneScope(nextScope);
    if (normalized.mode !== "all" && normalized.connectionIds.length === 0) return;
    setPhoneScope(normalized);
    scopeActive.current = false;
    eventGate.update(normalized, authorizedIds);
    eventGate.invalidate();
    setSwitching(true);
    const params = new URLSearchParams();
    params.set("mode", normalized.mode);
    if (normalized.mode !== "all") params.set("connectionIds", normalized.connectionIds.join(","));
    if (archived) params.set("archived", "1");
    if (conversationId) params.set("conversation", conversationId);
    router.push("/dashboard?" + params.toString());
  }, [data.archived, eventGate, router, authorizedIds.join(",")]);

  const [tags, setTags] = useState(data.tags);
  const [quickReplies, setQuickReplies] = useState(data.quickReplies);
  const [connections, setConnections] = useState(data.connections);
  const [serviceAvailable, setServiceAvailable] = useState(data.serviceAvailable);

  const [boardOpen, setBoardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  useDashboardBackGuard(() => setExitConfirmOpen(true));
  const [wallpaper, setWallpaper] = useState<WallpaperChoice>("doodle");
  const [presentation, setPresentation] = useState<InboxPresentation>(EMPTY_INBOX_PRESENTATION);
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const presentationKey = inboxPresentationKey(data.preferenceKey, connectionId);
  useEffect(() => {
    setPresentation(loadInboxPresentation(presentationKey));
    try { setWallpaper(localStorage.getItem(`${presentationKey}:wallpaper`) === "plain" ? "plain" : "doodle"); } catch { /* Optional browser preferences. */ }
    const sync = (event: StorageEvent) => {
      if (event.key === presentationKey) setPresentation(parseInboxPresentation(event.newValue));
      if (event.key === `${presentationKey}:wallpaper`) setWallpaper(event.newValue === "plain" ? "plain" : "doodle");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [presentationKey]);
  const togglePreference = (kind: "pinned" | "muted", id: string) => {
    if (!canAct(id)) return;
    const current = presentationRef.current;
    const next = { ...current, [kind]: current[kind].includes(id) ? current[kind].filter((item) => item !== id) : [...current[kind], id] };
    presentationRef.current = next;
    setPresentation(next);
    try { localStorage.setItem(presentationKey, JSON.stringify(next)); } catch { /* Session-only when browser storage is blocked. */ }
  };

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
  const [pairingAccountAuthorized, setPairingAccountAuthorized] = useState(false);
  const [pairingBaileysAcknowledged, setPairingBaileysAcknowledged] = useState(false);
  const [connectionNameOpen, setConnectionNameOpen] = useState(false);
  const [connectionName, setConnectionName] = useState("");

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
  const openChatIdsRef = useRef(openChatIds);
  const displayedChatIdsRef = useRef<string[]>([]);
  const handleSelectRef = useRef<(id: string) => void>(() => undefined);
  const activeOsNotificationsRef = useRef<Map<string, Notification>>(new Map());

  useEffect(() => {
    notificationPrefsRef.current = notificationPreferences;
  }, [notificationPreferences]);
  useEffect(() => {
    notificationPermRef.current = notificationPermission;
  }, [notificationPermission]);
  conversationsRef.current = conversations;
  useEffect(() => {
    openChatIdsRef.current = openChatIds;
  }, [openChatIds]);

  useEffect(() => {
    // Existing OS alerts must not retain callbacks from a previous selection/user.
    activeOsNotificationsRef.current.forEach((item) => item.close());
    activeOsNotificationsRef.current.clear();
  }, [eventGate, scopeVersion]);
  useEffect(() => () => {
    activeOsNotificationsRef.current.forEach((item) => item.close());
    activeOsNotificationsRef.current.clear();
  }, []);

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
      if (data.mode !== "supabase" || !canAct(id)) return;
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === id && conversation.unread_count !== 0
            ? { ...conversation, unread_count: 0 }
            : conversation,
        ),
      );
      try {
        // Chaves Baileys das mensagens de entrada já carregadas: somente
        // estas recebem confirmação de leitura externa, para não reenviar
        // recibos de mensagens lidas anteriormente.
        const conversation = conversationsRef.current.find((item) => item.id === id);
        const inboundMessages = (messagesRef.current[id] ?? [])
          .filter((message) => message.direction === "inbound" && typeof message.external_message_id === "string")
          .map((message) => ({
            remoteJid: conversation?.chat_jid ?? "",
            id: message.external_message_id as string,
            participant: message.sender_jid ?? null,
          }))
          .filter((key) => key.remoteJid !== "" && key.id !== "");
        const unreadCount = await markConversationRead(
          id,
          fetch,
          conversationConnection(id),
          ...(inboundMessages.length > 0 ? [inboundMessages] : []),
        );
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
    [data.mode, router, canAct, conversationConnection],
  );

  const markReadMany = useCallback(
    async (ids: string[]) => {
      if (data.mode !== "supabase") return { succeeded: [], failed: ids };
      const valid = ids.filter((id) => canAct(id));
      if (valid.length === 0) return { succeeded: [], failed: ids };
      // Guarda os contadores anteriores para reversão em falha parcial:
      // conversas que falharem não podem permanecer mostradas como lidas.
      const previous = new Map<string, number>();
      for (const id of valid) {
        const conv = conversationsRef.current.find((c) => c.id === id);
        previous.set(id, conv?.unread_count ?? 0);
      }
      // Otimista: zera os contadores das selecionadas imediatamente.
      setConversations((previousConversations) =>
        previousConversations.map((conversation) =>
          valid.includes(conversation.id) && conversation.unread_count !== 0
            ? { ...conversation, unread_count: 0 }
            : conversation,
        ),
      );
      // Marca cada conversa como lida; o envio de recibos externos só ocorre
      // ao abrir a conversa (mensagens já carregadas). Em lote, apenas zera o
      // contador interno. Falhas são isoladas por conversa para que uma falha
      // parcial não deixe conversas como lidas sem terem sido atualizadas.
      const succeeded: string[] = [];
      const failed: string[] = [];
      await Promise.all(
        valid.map(async (id) => {
          try {
            await markConversationRead(id, fetch, conversationConnection(id));
            succeeded.push(id);
          } catch {
            failed.push(id);
          }
        }),
      );
      if (failed.length > 0) {
        // Reverte o contador das que falharam e refresca o estado persistido.
        setConversations((previousConversations) =>
          previousConversations.map((conversation) =>
            failed.includes(conversation.id)
              ? {
                  ...conversation,
                  unread_count: previous.get(conversation.id) ?? conversation.unread_count,
                }
              : conversation,
          ),
        );
        router.refresh();
      }
      return { succeeded, failed };
    },
    [data.mode, router, canAct, conversationConnection],
  );

  const messagesRef = useRef(messagesCache);
  const pageRef = useRef(pageState);
  useEffect(() => {
    messagesRef.current = messagesCache;
  }, [messagesCache]);
  useEffect(() => {
    pageRef.current = pageState;
  }, [pageState]);

  const messageFetchesRef = useRef(new Map<string, Promise<void>>());
  const fetchMessages = useCallback(
    async (id: string, options: { force?: boolean; older?: boolean } = {}) => {
      if (!canAct(id)) return;
      if (data.mode === "demo") {
        const { getDemoMessages } = await import("@/lib/data/demo-data");
        if (!canAct(id)) return;
        setMessagesCache((previous) => ({ ...previous, [id]: getDemoMessages(id) }));
        setLoadingById((previous) => ({ ...previous, [id]: false }));
        return;
      }
      const { force = false, older = false } = options;
      if (!older && !force && messagesRef.current[id]) return;
      if (older && !pageRef.current[id]?.hasMore) return;

      const inFlight = messageFetchesRef.current.get(id);
      if (inFlight) return inFlight;

      const hasCachedMessages = Object.prototype.hasOwnProperty.call(messagesRef.current, id);
      if (older) setLoadingOlderById((previous) => ({ ...previous, [id]: true }));
      else if (!hasCachedMessages) setLoadingById((previous) => ({ ...previous, [id]: true }));
      setErrorsById((previous) => ({ ...previous, [id]: null }));

      const request = (async () => {
        try {
          const cursor = older ? pageRef.current[id] : null;
          const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
          if (cursor?.before) {
            params.set("before", cursor.before);
            if (cursor.beforeId) params.set("beforeId", cursor.beforeId);
          }
          const url = "/api/conversations/" + encodeURIComponent(id) + "/messages?" + params.toString();
          const response = await fetch(url, {
            cache: "no-store",
            headers: { "x-whatsapp-connection-id": conversationConnection(id) },
          });
          const body = (await response.json().catch(() => ({}))) as {
            messages?: Message[];
            hasMore?: boolean;
            nextBefore?: string | null;
            nextBeforeId?: string | null;
            error?: string;
          };
          if (!response.ok) throw new Error(body.error ?? "Erro ao carregar mensagens.");
          if (!canAct(id)) return;

          const incoming = (body.messages ?? []).filter((message) => message.conversation_id === id);
          setMessagesCache((previous) => ({
            ...previous,
            [id]: mergeConversationMessages(previous[id] ?? [], incoming),
          }));
          setPageState((previous) => ({
            ...previous,
            [id]: mergeHistoryPageState(previous[id], {
              hasMore: body.hasMore === true,
              before: body.nextBefore ?? incoming[0]?.sent_at ?? null,
              beforeId: body.nextBeforeId ?? incoming[0]?.id ?? null,
            }, older && incoming.length === 0),
          }));
        } catch (err) {
          if (!hasCachedMessages) {
            setErrorsById((previous) => ({
              ...previous,
              [id]: err instanceof Error ? err.message : "Erro desconhecido.",
            }));
          }
        } finally {
          if (!hasCachedMessages && !older) setLoadingById((previous) => ({ ...previous, [id]: false }));
          if (older) setLoadingOlderById((previous) => ({ ...previous, [id]: false }));
        }
      })();

      messageFetchesRef.current.set(id, request);
      try {
        await request;
      } finally {
        if (messageFetchesRef.current.get(id) === request) messageFetchesRef.current.delete(id);
      }
    },
    [canAct, conversationConnection, data.mode],
  );

  const refreshTimer = useRef<number | null>(null);
  const lastRefreshAt = useRef(0);
  const scheduleRefresh = useCallback(() => {
    const token = eventGate.token();
    if (!scopeActive.current || !eventGate.isCurrent(token)) return;
    if (refreshTimer.current !== null) return;
    // Realtime continua atualizando as bolhas imediatamente. A atualização
    // server-side do dashboard inteiro é limitada para não disparar dezenas
    // de leituras de conversas/conexões/tags em uma rajada de mensagens.
    const minimumIntervalMs = 1_200;
    const delay = Math.max(0, lastRefreshAt.current + minimumIntervalMs - Date.now());
    refreshTimer.current = window.setTimeout(() => {
      refreshTimer.current = null;
      if (!scopeActive.current || !eventGate.isCurrent(token)) return;
      lastRefreshAt.current = Date.now();
      router.refresh();
    }, delay);
  }, [router, eventGate]);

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

  // One in-flight metadata lookup per conversation/generation, shared by refresh + alert.
  // No resolved metadata cache that could survive a user/scope change.
  const originLookups = useMemo(() => new Map<string, Promise<ConversationSummary | null>>(), [eventGate, scopeVersion]);
  const resolveEventOrigin = useCallback((message: { conversation_id: string }): Promise<ConversationSummary | null> => {
    const known = conversationsRef.current.find((item) => item.id === message.conversation_id);
    if (known) return Promise.resolve(known);
    const pending = originLookups.get(message.conversation_id);
    if (pending) return pending;
    const lookup = (async () => {
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(message.conversation_id)}/scope`, { cache: "no-store" });
        if (!response.ok) return null;
        return await response.json() as ConversationSummary;
      } catch { return null; }
    })().finally(() => originLookups.delete(message.conversation_id));
    originLookups.set(message.conversation_id, lookup);
    return lookup;
  }, [originLookups]);

  const notifyInboundMessage = useCallback(
    async (message: Pick<Message, "id" | "conversation_id" | "direction" | "source" | "content" | "message_type" | "sender_name" | "origin_connection_id">) => {
      const token = eventGate.token();
      if (!scopeActive.current || !eventGate.isCurrent(scopeVersion) || message.direction !== "inbound" || message.source === "history") return;
      // Claim BEFORE async origin lookup: global and per-chat channels can deliver together.
      // Excluded/unknown events are consumed too; changing the selection never replays alerts.
      if (!eventGate.claim(message.id, message.conversation_id)) return;
      const origin = await resolveEventOrigin(message);
      if (!scopeActive.current || !eventGate.allows(message, origin, token)) return;
      const notificationOrigin = origin!;
      const originPreferences = notificationOrigin.whatsapp_connection_id === connectionId
        ? presentationRef.current : loadInboxPresentation(inboxPresentationKey(data.preferenceKey, notificationOrigin.whatsapp_connection_id));
      if (originPreferences.muted.includes(message.conversation_id)) return;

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

      if (decision.shouldPlaySound) {
        playNotificationChime();
      }

      if (decision.shouldShowDesktop) {
        const conv = notificationOrigin;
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
          title: `${title} · ${notificationOrigin.seller_name || "WhatsApp"} · ${prettyPhone(typeof notificationOrigin.connection_phone === "string" ? notificationOrigin.connection_phone : "")}`,
          body,
          tag: `cc-conv-${message.conversation_id}`,
          onClick: () => {
            if (!scopeActive.current || !eventGate.allows(message, notificationOrigin, token)) return;
            if (Boolean(notificationOrigin.archived_at) !== Boolean(data.archived)) {
              navigatePhoneScope(phoneScope, Boolean(notificationOrigin.archived_at), message.conversation_id);
            } else handleSelectRef.current(message.conversation_id);
          },
        });
        if (osNotification) {
          activeOsNotificationsRef.current.set(message.conversation_id, osNotification);
        }
      }
    },
    [connectionId, data.archived, data.preferenceKey, phoneScope, navigatePhoneScope, eventGate, scopeVersion, resolveEventOrigin],
  );

  // Um único canal recebe mensagens de todas as conversas permitidas por RLS.
  // O cache e a prévia são atualizados localmente; não fazemos router.refresh por mensagem.
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;

    let listening = true;
    const token = eventGate.token();
    const isCurrent = () => listening && scopeActive.current && eventGate.isCurrent(token);
    const resilience = createRealtimeResilienceTracker();
    let fallbackTimer: number | null = null;

    const rehydrateAfterGap = () => {
      if (!isCurrent()) return;
      scheduleRefresh();
      for (const id of displayedChatIdsRef.current) {
        void fetchMessages(id, { force: true });
      }
    };

    const resetFallbackTimer = () => {
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
      fallbackTimer = window.setInterval(() => {
        if (!isCurrent() || document.visibilityState !== "visible") return;
        rehydrateAfterGap();
      }, resilience.fallbackPollIntervalMs());
    };

    const channel = supabase
      .channel("dashboard:conversations")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, (payload) => {
        if (!isCurrent()) return;
        const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
          (Partial<ConversationSummary> & { id?: string; whatsapp_connection_id?: string });
        if (!row?.id) return;
        if (!row.whatsapp_connection_id) {
          scheduleRefresh();
          return;
        }
        if (!eventGate.allows(
          { conversation_id: row.id },
          row as { id: string; whatsapp_connection_id: string },
          token,
        )) return;

        if (payload.eventType === "DELETE") {
          setConversations((previous) => previous.filter((item) => item.id !== row.id));
          return;
        }

        const current = conversationsRef.current.find((item) => item.id === row.id);
        if (!current) {
          scheduleRefresh();
          return;
        }

        const metadataChanged = hasMetadataOnlyConversationUpdate(current, row as RealtimeConversationRow);
        if (metadataChanged) {
          scheduleRefresh();
          return;
        }
        setConversations((previous) => previous.map((item) =>
          item.id === row.id ? mergeRealtimeConversationRow(item, row as RealtimeConversationRow) : item,
        ));
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: "source=eq.live" }, (payload) => {
        if (!isCurrent()) return;
        const incoming = (payload.eventType === "DELETE" ? payload.old : payload.new) as Message;
        if (!incoming?.conversation_id) return;
        if (payload.eventType === "INSERT" && incoming.id && incoming.direction === "inbound") {
          void notifyInboundMessage(incoming);
        }

        void resolveEventOrigin(incoming).then((origin) => {
          if (!isCurrent() || !origin || !eventGate.allows(incoming, origin, token)) return;
          if (Boolean(origin.archived_at) !== Boolean(data.archived)) return;

          if (payload.eventType === "DELETE") {
            scheduleRefresh();
            return;
          }

          const conversationId = incoming.conversation_id;
          if (openChatIdsRef.current.includes(conversationId)) {
            setMessagesCache((previous) => ({
              ...previous,
              [conversationId]: mergeConversationMessages(previous[conversationId] ?? [], [incoming]),
            }));
          }

          if (payload.eventType === "INSERT" || payload.eventType === "UPDATE") {
            setConversations((previous) => {
              const index = previous.findIndex((item) => item.id === conversationId);
              if (index < 0) {
                return payload.eventType === "INSERT"
                  ? [...previous, mergeRealtimeMessageSummary(origin, incoming)]
                  : previous;
              }
              return previous.map((item) => item.id === conversationId
                ? mergeRealtimeMessageSummary(item, incoming)
                : item);
            });
          }

          if (payload.eventType === "INSERT") {
            const isHidden = typeof document !== "undefined" && document.visibilityState === "hidden";
            if (
              incoming.direction === "inbound" &&
              incoming.source !== "history" &&
              !isHidden &&
              displayedChatIdsRef.current.includes(conversationId)
            ) {
              void markRead(conversationId);
            }
          }
        });
      })
      .subscribe((status) => {
        if (!isCurrent()) return;
        const decision = resilience.onChannelStatus("conversations", status);
        setRealtimeHealth(decision.health);
        resetFallbackTimer();
        if (decision.shouldRehydrate) rehydrateAfterGap();
      });

    const connectionChannel = supabase
      .channel("dashboard:whatsapp-connections")
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_connections" }, () => {
        scheduleRefresh();
      })
      .subscribe((status) => {
        if (!isCurrent()) return;
        const decision = resilience.onChannelStatus("connections", status);
        setRealtimeHealth(decision.health);
        resetFallbackTimer();
        if (decision.shouldRehydrate) rehydrateAfterGap();
      });

    const handleVisibilityRecovery = () => {
      if (!isCurrent()) return;
      const decision = resilience.onVisibilityChange(document.visibilityState);
      if (decision.shouldRehydrate) rehydrateAfterGap();
    };

    const handleNetworkOnline = () => {
      if (!isCurrent()) return;
      const decision = resilience.onNetworkOnline();
      if (decision.shouldRehydrate) rehydrateAfterGap();
    };

    resetFallbackTimer();
    document.addEventListener("visibilitychange", handleVisibilityRecovery);
    window.addEventListener("online", handleNetworkOnline);

    return () => {
      listening = false;
      document.removeEventListener("visibilitychange", handleVisibilityRecovery);
      window.removeEventListener("online", handleNetworkOnline);
      void supabase.removeChannel(channel);
      void supabase.removeChannel(connectionChannel);
      if (fallbackTimer !== null) window.clearInterval(fallbackTimer);
    };
  }, [
    data.mode,
    data.archived,
    scheduleRefresh,
    router,
    notifyInboundMessage,
    eventGate,
    scopeVersion,
    resolveEventOrigin,
    markRead,
    fetchMessages,
  ]);

  // Keep full message updates (including history-media completion) only for
  // chats that are actually open. The organization-wide channel above is
  // restricted to live messages, preventing history backfills from flooding
  // every connected browser session.
  useEffect(() => {
    if (data.mode !== "supabase" || openChatIds.length === 0) return;
    const supabase = createClient();
    if (!supabase) return;

    let listening = true;
    const token = eventGate.token();
    const isCurrent = () => listening && scopeActive.current && eventGate.isCurrent(token);
    const activeIds = [...new Set(openChatIds)].filter((id) => canAct(id));
    const unsubscribe = activeIds.map((id) => {
      // The initial SUBSCRIBED and every recovery after an interruption must
      // reconcile the open conversation: Postgres Changes does not replay
      // events missed while the socket was disconnected.
      let needsReconciliation = true;
      return subscribeConversationRealtime(
        supabase,
        id,
        (message) => {
          if (!isCurrent() || !canAct(id)) return;
          if (message.locally_deleted_at) {
            setMessagesCache((previous) => ({
              ...previous,
              [id]: (previous[id] ?? []).filter((item) => item.id !== message.id),
            }));
            return;
          }
          setMessagesCache((previous) => ({
            ...previous,
            [id]: mergeConversationMessages(previous[id] ?? [], [message]),
          }));
          setConversations((previous) =>
            previous.map((item) => item.id === id ? mergeRealtimeMessageSummary(item, message) : item),
          );
        },
        (message) => {
          if (!isCurrent() || !canAct(id)) return;
          if (message.locally_deleted_at) {
            setMessagesCache((previous) => ({
              ...previous,
              [id]: (previous[id] ?? []).filter((item) => item.id !== message.id),
            }));
            return;
          }
          setMessagesCache((previous) => ({
            ...previous,
            [id]: mergeConversationMessages(previous[id] ?? [], [message]),
          }));
          setConversations((previous) =>
            previous.map((item) => item.id === id ? mergeRealtimeMessageSummary(item, message) : item),
          );
        },
        {
          onDelete: (message) => {
            if (!isCurrent() || !canAct(id) || typeof message.id !== "string") return;
            setMessagesCache((previous) => ({
              ...previous,
              [id]: (previous[id] ?? []).filter((item) => item.id !== message.id),
            }));
          },
          onStatus: (status) => {
            if (!isCurrent() || !canAct(id)) return;
            const normalized = String(status || "").toUpperCase();
            if (normalized === "SUBSCRIBED") {
              if (needsReconciliation) {
                needsReconciliation = false;
                void fetchMessages(id, { force: true });
              }
            } else if (normalized === "CHANNEL_ERROR" || normalized === "TIMED_OUT" || normalized === "CLOSED") {
              needsReconciliation = true;
            }
          },
        },
      );
    });

    return () => {
      listening = false;
      unsubscribe.forEach((stop) => stop());
    };
  }, [data.mode, openChatIds, canAct, eventGate, scopeVersion, fetchMessages]);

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
      if (event.key === "Escape" && !event.defaultPrevented && (infoOpen || mobileNavOpen)) {
        setInfoOpen(false);
        setMobileNavOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [infoOpen, mobileNavOpen, selectedId]);

  const handleSelect = useCallback(
    (id: string) => {
      if (!canAct(id)) return;
      const existingNotification = activeOsNotificationsRef.current.get(id);
      if (existingNotification) {
        existingNotification.close();
        activeOsNotificationsRef.current.delete(id);
      }
      setBoardOpen(false);
      setSelectedId(id);
      setOpenChatIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
      setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
      setMobileNavOpen(false);
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead, canAct],
  );

  useEffect(() => {
    handleSelectRef.current = handleSelect;
  }, [handleSelect]);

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

  const pendingTextRequests = useRef(new Map<string, { text: string; requestId: string }>());

  // Estado de resposta (reply) por conversa: guarda a mensagem citada para a
  // quote visual no compositor. O envio cita a mensagem validada pelo backend.
  const [replyTo, setReplyTo] = useState<Record<string, { id: string; senderName: string | null; snippet: string }>>({});

  const replySnippet = (message: Message): string => {
    const text = message.content ?? "";
    const trimmed = text.trim();
    if (!trimmed) return "";
    return trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed;
  };

  const startReply = useCallback((conversationId: string, message: Message) => {
    setReplyTo((prev) => ({
      ...prev,
      [conversationId]: {
        id: message.id,
        senderName: message.sender_name,
        snippet: replySnippet(message),
      },
    }));
  }, []);

  const cancelReply = useCallback((conversationId: string) => {
    setReplyTo((prev) => {
      if (!prev[conversationId]) return prev;
      const next = { ...prev };
      delete next[conversationId];
      return next;
    });
  }, []);
  const handleSendMessage = useCallback(
    async (conversationId: string, text: string) => {
      if (!canAct(conversationId)) throw new Error("Conversa fora da conexão selecionada.");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const fingerprint = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      const storageKey = `wa-text-request:${conversationId}:${fingerprint}`;
      let retained: string | null = null;
      try { retained = sessionStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
      let pending = pendingTextRequests.current.get(conversationId);
      if (!pending || pending.text !== text) {
        pending = { text, requestId: retained && /^[0-9a-f-]{36}$/i.test(retained) ? retained : crypto.randomUUID() };
        // Only a payload hash and opaque UUID, never message content. Retain
        // after ambiguous errors/reload in this tab until confirmed persisted.
        try { sessionStorage.setItem(storageKey, pending.requestId); } catch { /* In-memory retry remains safe. */ }
        pendingTextRequests.current.set(conversationId, pending);
      }
      if (!canAct(conversationId)) throw new Error("A conexão selecionada mudou.");
      const response = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-whatsapp-connection-id": conversationConnection(conversationId) },
        body: JSON.stringify({
          text,
          requestId: pending.requestId,
          ...(replyTo[conversationId] ? { repliedToMessageId: replyTo[conversationId].id } : {}),
        }),
        cache: "no-store",
      });
      const result = (await response.json().catch(() => ({}))) as {
        accepted?: boolean;
        error?: string;
      };
      if (!response.ok || result.accepted !== true) {
        throw new Error(result.error || "Não foi possível confirmar o envio.");
      }

      pendingTextRequests.current.delete(conversationId);
      try { sessionStorage.removeItem(storageKey); } catch { /* Optional storage. */ }
      cancelReply(conversationId);
      // O realtime já insere a mensagem no cache assim que o banco confirma.
      // A leitura imediata é best-effort e não deve manter o compositor em
      // estado "enviando" depois do aceite durável do serviço WhatsApp.
      void fetchMessages(conversationId, { force: true });
      scheduleRefresh();
    },
    [fetchMessages, scheduleRefresh, canAct, conversationConnection, replyTo, cancelReply],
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
      if (!canAct(conversationId)) throw new Error("Conversa fora da conexão selecionada.");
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
        xhr.setRequestHeader("x-whatsapp-connection-id", conversationConnection(conversationId));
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
    [fetchMessages, router, canAct, conversationConnection],
  );

  const [forwardingState, setForwardingState] = useState<{
    conversationId: string;
    message: Message;
  } | null>(null);

  const handleForwardMessage = useCallback(
    async (targetConversationIds: string[], requestIds: Record<string, string>) => {
      if (!forwardingState || !canAct(forwardingState.conversationId)) return { succeededIds: [], failed: targetConversationIds.map((targetId) => ({ targetId, error: "A conversa de origem não está mais disponível." })) };
      const succeededIds: string[] = [];
      const failed: Array<{ targetId: string; error: string }> = [];

      for (const targetConversationId of targetConversationIds) {
        const requestId = requestIds[targetConversationId];
        if (!requestId || !canAct(targetConversationId)) {
          failed.push({ targetId: targetConversationId, error: "Identificador da tentativa não encontrado. Remova e selecione o contato novamente." });
          continue;
        }
        try {
          const response = await fetch(
            `/api/conversations/${forwardingState.conversationId}/messages/${forwardingState.message.id}/forward`,
            {
              method: "POST",
              headers: { "content-type": "application/json", "x-whatsapp-connection-id": conversationConnection(forwardingState.conversationId) },
              body: JSON.stringify({ targetConversationId, requestId }),
              cache: "no-store",
            },
          );
          const result = (await response.json().catch(() => ({}))) as { accepted?: boolean; error?: string };
          if (!response.ok || result.accepted !== true) {
            failed.push({ targetId: targetConversationId, error: result.error || "Não foi possível confirmar o encaminhamento." });
            continue;
          }
          succeededIds.push(targetConversationId);
          if (messagesRef.current[targetConversationId]) {
            await fetchMessages(targetConversationId, { force: true });
          }
        } catch (err) {
          failed.push({ targetId: targetConversationId, error: err instanceof Error ? err.message : "Falha de comunicação ao encaminhar." });
        }
      }

      if (succeededIds.length > 0) {
        const names = conversations
          .filter((item) => succeededIds.includes(item.id))
          .map((item) => item.customer_name);
        setToast({
          id: `forwarded-${requestIds[succeededIds[0]] ?? crypto.randomUUID()}`,
          tone: "success",
          message: succeededIds.length === 1
            ? `Mensagem encaminhada para ${names[0] ?? "o contato"}.`
            : `Mensagem encaminhada para ${succeededIds.length} contatos.`,
        });
        router.refresh();
      }
      return { succeededIds, failed };
    },
    [conversations, fetchMessages, forwardingState, router, canAct, conversationConnection],
  );

  // Estado de exclusão local de mensagem (#145). O Baileys 7.0.0 não oferece
  // exclusão de mensagens; a ação remove a mensagem apenas do painel local.
  const [deletingState, setDeletingState] = useState<{
    conversationId: string;
    message: Message;
  } | null>(null);

  const handleDeleteMessage = useCallback(
    async (message: Message): Promise<{ ok: boolean; error?: string }> => {
      if (!deletingState || !canAct(deletingState.conversationId)) {
        return { ok: false, error: "A conversa de origem não está mais disponível." };
      }
      try {
        const response = await fetch(
          `/api/conversations/${deletingState.conversationId}/messages/${message.id}`,
          {
            method: "DELETE",
            headers: { "x-whatsapp-connection-id": conversationConnection(deletingState.conversationId) },
            cache: "no-store",
          },
        );
        const result = (await response.json().catch(() => ({}))) as {
          deleted?: boolean;
          error?: string;
          scope?: { local_only?: boolean; whatsapp_revoked?: boolean };
        };
        if (!response.ok || result.deleted !== true) {
          return { ok: false, error: result.error || "Não foi possível excluir a mensagem." };
        }
        // Remove a mensagem do cache local imediatamente (o histórico recarregado
        // já a oculta via locally_deleted_at).
        const cache = messagesRef.current[deletingState.conversationId];
        if (cache) {
          messagesRef.current[deletingState.conversationId] = cache.filter(
            (item) => item.id !== message.id,
          );
          setMessagesCache((prev) => ({
            ...prev,
            [deletingState.conversationId]: messagesRef.current[deletingState.conversationId],
          }));
        }
        setToast({
          id: `deleted-${message.id}`,
          tone: "success",
          message: "Mensagem removida do painel local. A mensagem permanece no WhatsApp.",
        });
        void fetchMessages(deletingState.conversationId, { force: true });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Falha de comunicação ao excluir." };
      }
    },
    [deletingState, canAct, conversationConnection, fetchMessages, setToast],
  );

  const handleLogout = useCallback(async () => {
    try {
      if (isSupabaseConfigured()) {
        await requestServerLogout();
        // O Route Handler já revogou a sessão e limpou os cookies no servidor.
        // Esta segunda chamada sincroniza o cliente local, mas não substitui a confirmação HTTP.
        const supabase = createClient();
        if (supabase) await supabase.auth.signOut().catch(() => undefined);
      }

      scopeActive.current = false;
      eventGate.setActive(false);
      activeOsNotificationsRef.current.forEach((item) => item.close());
      activeOsNotificationsRef.current.clear();
      router.push("/login");
      router.refresh();
    } catch {
      setToast({
        id: `logout-failed-${Date.now()}`,
        tone: "danger",
        message: "Não foi possível encerrar sua sessão. Você continua conectado; tente novamente.",
      });
    }
  }, [router, eventGate]);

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
          message: `WhatsApp ${target.display_name ? `${target.display_name} · ` : ""}${prettyPhone(target.phone_number)} conectado com sucesso.`,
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
    setPairingAccountAuthorized(false);
    setPairingBaileysAcknowledged(false);
    setConnectionName("");
    setConnectionNameOpen(false);
    setPairingOpen(true);
  }, []);

  const requestPairingCode = async (overrideForceReset?: boolean, displayName?: string) => {
    if (!pairingAccountAuthorized || !pairingBaileysAcknowledged) {
      setPairingError(
        "Confirme as duas declarações obrigatórias abaixo antes de gerar o código de pareamento.",
      );
      return;
    }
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
        headers: { "content-type": "application/json", "x-whatsapp-connection-id": connectionId ?? "" },
        body: JSON.stringify({
          phone,
          accountType,
          ...(displayName?.trim() ? { displayName: displayName.trim() } : {}),
          consent: {
            accountAuthorized: pairingAccountAuthorized,
            baileysAcknowledged: pairingBaileysAcknowledged,
          },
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
      // Atualiza somente a lista em memória. router.refresh() pode revalidar os
      // dados do dashboard, remontar o shell e apagar o código recém-gerado antes
      // de o usuário conseguir copiá-lo e inseri-lo no WhatsApp.
      void refreshConnectionsLive();
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : "Erro ao solicitar o código.");
    } finally {
      setPairingLoading(false);
    }
  };

  const handlePairing = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pairingLoading) return;
    const phoneDigits = phone.replace(/\D/g, "").length;
    if (phoneDigits < 10 || phoneDigits > 15) {
      setPairingError("Informe um número válido com DDD e código do país.");
      return;
    }
    // Números já cadastrados seguem direto para o pareamento. Um número novo
    // recebe o diálogo de nome antes de ser registrado e pareado.
    if (findConnectionForPhone(connections, phone)) {
      await requestPairingCode();
      return;
    }
    setConnectionName("");
    setConnectionNameOpen(true);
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

  const handleInboxSearch = useCallback((search: string) => setFilters((previous) => ({ ...previous, search })), []);
  const filteredConversations = useMemo(() => filterConversations(conversations, filters), [conversations, filters]);
  const groups = useMemo(() => groupIntoBoard(conversations, filters), [conversations, filters]);
  const summary = useMemo(() => summarizeBoard(conversations), [conversations]);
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
    // CSS hides the secondary pane below 1600px; hidden panes must not count as read/visible.
    const media = window.matchMedia("(min-width: 1600px)");
    const syncVisible = () => { displayedChatIdsRef.current = media.matches ? displayedChatIds : selectedId ? [selectedId] : []; };
    syncVisible();
    media.addEventListener("change", syncVisible);
    return () => media.removeEventListener("change", syncVisible);
  }, [displayedChatIds, selectedId]);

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

  // Polling refreshes data only. Unread deltas have neither reliable message ID nor
  // source; fabricating live events here duplicates replay/history notifications.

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
    boardActive: boardOpen && selectedId === null,
    onOpenBoard: () => { setBoardOpen(true); setSelectedId(null); setInfoOpen(false); setMobileNavOpen(false); },
    onOpenInbox: () => { setBoardOpen(false); setSelectedId(null); setInfoOpen(false); setMobileNavOpen(false); },
    onOpenSettings: () => { setSettingsOpen(true); setMobileNavOpen(false); },
    onOpenArchived: () => { navigatePhoneScope(phoneScope, !Boolean(data.archived)); setMobileNavOpen(false); },
    archivedActive: Boolean(data.archived),
    isAdmin: data.isAdmin,
    userEmail: data.userEmail,
    onOpenConnections: () => setConnectionsOpen(true),
    onOpenTags: () => setTagsOpen(true),
    onOpenQuickReplies: () => setQuickRepliesOpen(true),
    onLogout: () => void handleLogout(),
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

  const handleArchive = async (id: string) => {
    if (!canAct(id)) return;
    try {
      if (data.mode === "supabase") {
        const response = await fetch(`/api/conversations/${id}/archive`, {
          method: "PATCH",
          headers: { "content-type": "application/json", "x-whatsapp-connection-id": conversationConnection(id) },
          body: JSON.stringify({ archived: !data.archived }),
        });
        if (!response.ok) throw new Error("Não foi possível atualizar o arquivamento.");
      }
      closeChat(id);
      setConversations((rows) => rows.filter((c) => c.id !== id));
      router.refresh();
    } catch {
      setToast({ id: `archive-${id}`, tone: "danger", message: "Não foi possível atualizar o arquivamento. Tente novamente." });
    }
  };

  const handleMarkUnread = async (id: string) => {
    if (!canAct(id)) return;
    try {
      if (data.mode === "supabase") {
        const response = await fetch(`/api/conversations/${id}/status`, {
          method: "PATCH", headers: { "content-type": "application/json", "x-whatsapp-connection-id": conversationConnection(id) },
          body: JSON.stringify({ markUnread: true }),
        });
        if (!response.ok) throw new Error("workflow_update_failed");
      }
      if (!canAct(id)) return;
      closeChat(id);
      setConversations((rows) => rows.map((c) => c.id === id ? { ...c, unread_count: Math.max(c.unread_count, 1) } : c));
      router.refresh();
    } catch { setToast({ id: `unread-${id}`, tone: "danger", message: "Não foi possível marcar como não lida." }); }
  };
  const openContactInfo = (id: string) => { if (canAct(id)) { handleSelect(id); setInfoOpen(true); } };

  const showInfoPanel = Boolean(selectedConversation && infoOpen);
  // Desktop >= 1440px fora do modo dividido: painel de 360px empurra o conteúdo sem overlay.
  const desktopPushPanel = !splitMode;

  return (
    <div data-wallpaper={wallpaper} className="wa-workspace flex h-[100dvh] min-w-0 overflow-hidden bg-bg">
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
        {data.mode === "supabase" && realtimeHealth === "degraded" ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1 text-xs font-medium text-ink"
          >
            <span className="h-2 w-2 rounded-full bg-warning animate-pulse" aria-hidden="true" />
            <span>Reconectando canal em tempo real · sincronização automática ativa</span>
          </div>
        ) : null}
        {switching ? <p role="status" className="p-6 text-body text-ink-2">Carregando caixa de entrada…</p> : <>
        <main className="relative z-0 flex min-h-0 flex-1 overflow-hidden">
          {selectedId === null && boardOpen ? (
            <div
              id="workspace-panel-board"
              role="tabpanel"
              aria-labelledby="dock-tab-board"
              className="flex min-h-0 min-w-0 flex-1 flex-col"
            >
              <div
                data-testid="mobile-board-toolbar"
                className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 md:hidden"
              >
                <button
                  type="button"
                  aria-label="Voltar para a caixa de conversas"
                  onClick={() => {
                    setBoardOpen(false);
                    setSelectedId(null);
                    setInfoOpen(false);
                  }}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <div className="flex min-w-0 flex-1 items-center gap-2 text-ink">
                  <Columns3 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate text-sm font-semibold">Quadro de atendimento</span>
                </div>
                <button
                  type="button"
                  aria-label="Abrir configurações"
                  onClick={() => setSettingsOpen(true)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Settings className="h-5 w-5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Sair da conta"
                  onClick={() => void handleLogout()}
                  className="inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <LogoutIcon className="h-5 w-5" aria-hidden="true" />
                  <span className="text-xs font-medium">Sair</span>
                </button>
              </div>
              <div
                data-testid="desktop-board-toolbar"
                className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 hidden md:flex"
              >
                <button
                  type="button"
                  aria-label="Voltar para a caixa de conversas"
                  onClick={() => {
                    setBoardOpen(false);
                    setSelectedId(null);
                    setInfoOpen(false);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-md text-ink-2 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                  <span className="text-sm font-medium">Conversas</span>
                </button>
                <div className="flex min-w-0 flex-1 items-center gap-2 text-ink">
                  <Columns3 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate text-sm font-semibold">Quadro de atendimento</span>
                </div>
              </div>
              <div className="min-h-0 min-w-0 flex-1">
              <ConversationBoard
                groups={groups}
                tags={tags}
                selectedId={selectedId}
                onSelect={handleSelect}
                onOpenContactInfo={(id) => {
                  if (!canAct(id)) return;
                  setBoardOpen(false);
                  setSelectedId(id);
                  setOpenChatIds((previous) =>
                    previous.includes(id) ? previous : [...previous, id],
                  );
                  setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
                  setMobileNavOpen(false);
                  setInfoOpen(true);
                  void fetchMessages(id);
                }}
                onArchive={(id) => void handleArchive(id)}
                mobileLane={mobileLane}
                onMobileLaneChange={setMobileLane}
              />
              </div>
            </div>
          ) : (
            <>
            <SidebarConversations key={presentationKey} conversations={filteredConversations} tags={tags} archived={Boolean(data.archived)} onOpenArchived={() => navigatePhoneScope(phoneScope, !Boolean(data.archived))} selectedId={selectedId}
              search={filters.search} onSearchChange={handleInboxSearch}
              onSelect={handleSelect} onOpenInfo={openContactInfo} onArchive={(id) => void handleArchive(id)} onMarkUnread={(id) => void handleMarkUnread(id)} onMarkReadMany={(ids) => markReadMany(ids)}
              presentation={presentation} onTogglePreference={togglePreference} hiddenOnMobile={selectedId !== null}
              onOpenBoard={() => { setBoardOpen(true); setSelectedId(null); setInfoOpen(false); }} />
            {selectedId === null ? <ChatHistory empty /> : <div
              className={cn(
                "grid min-h-0 min-w-0 flex-1",
                desktopPushPanel &&
                  "min-[1440px]:transition-[grid-template-columns] min-[1440px]:duration-[320ms] min-[1440px]:ease-emphasized",
                desktopPushPanel
                  ? showInfoPanel
                    ? "grid-cols-1 min-[1440px]:grid-cols-[minmax(0,1fr)_360px]"
                    : "grid-cols-1 min-[1440px]:grid-cols-[minmax(0,1fr)_0px]"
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
                        displayedChatIds.length === 2 && "min-[1600px]:min-w-[440px]",
                        isSplitSecondary && "hidden min-[1600px]:flex",
                        colIndex > 0 && "min-[1600px]:border-l min-[1600px]:border-line",
                      )}
                    >
                      <ChatHistory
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
                        onLogout={() => void handleLogout()}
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
                        onReplyMessage={
                          data.mode === "supabase" && data.isAdmin
                            ? (message) => startReply(chatId, message)
                            : undefined
                        }
                        repliedTo={
                          data.mode === "supabase" && data.isAdmin
                            ? (replyTo[chatId] ?? null)
                            : null
                        }
                        onCancelReply={
                          data.mode === "supabase" && data.isAdmin
                            ? () => cancelReply(chatId)
                            : undefined
                        }
                        onDeleteMessage={
                          data.mode === "supabase" && data.isAdmin
                            ? (message) => setDeletingState({ conversationId: chatId, message })
                            : undefined
                        }
                      />
                    </div>
                  );
                })}
              </div>

              {/* Coluna fixa que empurra o conteúdo no desktop >= 1440px (sem overlay) */}
              {desktopPushPanel && (
                <div
                  id="customer-info-panel-desktop"
                  aria-hidden={!showInfoPanel}
                  className={cn(
                    "hidden min-h-0 overflow-hidden bg-surface min-[1440px]:block",
                    showInfoPanel ? "w-[360px] border-l border-line" : "w-0 border-l-0",
                  )}
                >
                  {showInfoPanel && selectedConversation && (
                    <div className="h-full w-[360px]">
                      <ContactInfo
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
            </div>}
            </>
          )}
        </main>
        </>}
      </div>

      {/* Painel do contato como gaveta (768-1439px ou modo dividido) e folha inferior (< 768px) */}
      {!switching && showInfoPanel && selectedConversation && (
        <div
          id="customer-info-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Informações do cliente"
          className={cn(
            "fixed inset-0 z-40",
            desktopPushPanel && "min-[1440px]:hidden",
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
              <ContactInfo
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

      <SettingsPage onAccountDeleted={() => void handleLogout()} open={settingsOpen} onClose={() => setSettingsOpen(false)} userEmail={data.userEmail} isAdmin={data.isAdmin} mode={data.mode}
        connections={connections} serviceAvailable={serviceAvailable} quickReplyCount={quickReplies.length} tags={tags}
        onOpenConnections={() => setConnectionsOpen(true)} onOpenPairing={() => openPairing()} onOpenQuickReplies={() => setQuickRepliesOpen(true)}
        preferences={notificationPreferences} onPreferencesChange={handleNotificationPreferencesChange} permission={notificationPermission}
        onRequestPermission={handleRequestNotificationPermission} onTestNotification={handleTestNotification}
        phoneScope={phoneScope} onPhoneScopeChange={(next) => navigatePhoneScope(next)}
        filters={filters} onFiltersChange={setFilters} onClearFilters={() => setFilters(DEFAULT_FILTERS)}
        wallpaper={wallpaper} onWallpaperChange={(next) => { setWallpaper(next); try { localStorage.setItem(`${presentationKey}:wallpaper`, next); } catch { /* Optional preference. */ } }} />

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
        className="wa-workspace"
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
          <div className="rounded-lg border border-line bg-ok-tint p-4">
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

              <div className="space-y-2.5 rounded-lg border border-line bg-surface-2/70 p-3 text-caption leading-5 text-ink-2">
                <p className="font-medium text-ink">
                  Declarações obrigatórias para conexão (integração não oficial via Baileys)
                </p>

                <label
                  htmlFor="wa-consent-authorized"
                  className="flex cursor-pointer items-start gap-2.5"
                >
                  <input
                    id="wa-consent-authorized"
                    type="checkbox"
                    checked={pairingAccountAuthorized}
                    onChange={(event) => {
                      setPairingAccountAuthorized(event.target.checked);
                      if (pairingError) setPairingError(null);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong accent-[var(--primary)]"
                  />
                  <span>
                    Declaro possuir autorização legítima para vincular este número em nome da
                    organização e dar ciência à equipe envolvida.
                  </span>
                </label>

                <label
                  htmlFor="wa-consent-baileys"
                  className="flex cursor-pointer items-start gap-2.5"
                >
                  <input
                    id="wa-consent-baileys"
                    type="checkbox"
                    checked={pairingBaileysAcknowledged}
                    onChange={(event) => {
                      setPairingBaileysAcknowledged(event.target.checked);
                      if (pairingError) setPairingError(null);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-line-strong accent-[var(--primary)]"
                  />
                  <span>
                    Estou ciente de que a conexão usa integração não oficial (Baileys), sem garantia
                    contra bloqueios pelo WhatsApp, e aceito o{" "}
                    <a
                      href="/consentimento-whatsapp"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                    >
                      Termo de Conexão WhatsApp
                    </a>
                    .
                  </span>
                </label>
              </div>

              <Button
                type="submit"
                variant="primary"
                className="w-full"
                loading={pairingLoading}
                disabled={
                  pairingLoading ||
                  !pairingAccountAuthorized ||
                  !pairingBaileysAcknowledged ||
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

      <Dialog
        open={connectionNameOpen}
        onClose={() => !pairingLoading && setConnectionNameOpen(false)}
        title="Qual nome deseja dar a esta conexão?"
        description={`Número validado: ${phone}. O nome é apenas um identificador visual; o telefone e o ID continuam sendo a identidade real.`}
        size="confirm"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={pairingLoading}
              onClick={() => {
                setConnectionNameOpen(false);
                void requestPairingCode();
              }}
            >
              Continuar sem nome
            </Button>
            <Button
              variant="primary"
              disabled={pairingLoading || !connectionName.trim() || connectionName.trim().length > 80}
              loading={pairingLoading}
              onClick={() => {
                setConnectionNameOpen(false);
                void requestPairingCode(undefined, connectionName.trim());
              }}
            >
              Salvar nome
            </Button>
          </>
        }
      >
        <label htmlFor="new-whatsapp-connection-name" className="mb-1.5 block text-aux font-medium text-ink">
          Nome personalizado
        </label>
        <TextInput
          id="new-whatsapp-connection-name"
          value={connectionName}
          onChange={(event) => setConnectionName(event.target.value)}
          maxLength={80}
          autoComplete="off"
          placeholder="Ex.: Atendimento principal"
        />
        <p className="mt-1.5 text-caption text-ink-3">Até 80 caracteres. Se continuar sem nome, o telefone será usado como identificação.</p>
      </Dialog>

      <Dialog
        open={exitConfirmOpen}
        onClose={() => setExitConfirmOpen(false)}
        historyAware={false}
        title="Deseja sair do sistema?"
        description="Ao sair, sua sessão será encerrada e será necessário fazer login novamente para acessar o sistema."
        size="confirm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExitConfirmOpen(false)}>
              Permanecer no sistema
            </Button>
            <Button variant="danger-solid" onClick={() => void handleLogout()}>
              Sair da conta
            </Button>
          </>
        }
      >
        <p className="text-body leading-6 text-ink-2">
          Sua sessão só será encerrada se você confirmar a saída.
        </p>
      </Dialog>

      <ForwardMessageDialog
        open={!switching && Boolean(forwardingState)}
        message={forwardingState?.message ?? null}
        sourceConversationId={forwardingState?.conversationId ?? null}
        conversations={conversations}
        onClose={() => setForwardingState(null)}
        onConfirm={handleForwardMessage}
      />

      <DeleteMessageDialog
        open={!switching && Boolean(deletingState)}
        message={deletingState?.message ?? null}
        onClose={() => setDeletingState(null)}
        onConfirm={handleDeleteMessage}
      />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
