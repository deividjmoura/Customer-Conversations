"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ConnectionOverview, DashboardData, Message } from "@/lib/types";
import { CONNECTION_STATUS_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { prettyPhone } from "@/lib/design";
import {
  DEFAULT_FILTERS,
  groupIntoBoard,
  summarizeBoard,
  type ConversationFilters,
  type LaneId,
} from "@/lib/design";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { subscribeConversationRealtime } from "@/lib/whatsapp/realtime";
import { markConversationRead } from "@/lib/whatsapp/mark-conversation-read";
import { Button } from "@/components/ui/button";
import { Field, Select, TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/overlay";
import { CopyIcon, PhoneIcon, SmartphoneIcon } from "@/components/ui/icons";
import { AppSidebar } from "./app-sidebar";
import { TopBar } from "./top-bar";
import { ConversationBoard } from "./conversation-board";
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

function mergeMessages(current: Message[], incoming: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of current) byId.set(message.id, message);
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => {
    const delta = Date.parse(a.sent_at) - Date.parse(b.sent_at);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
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
  const [openChatIds, setOpenChatIds] = useState<string[]>(initialConversationId ? [initialConversationId] : []);
  const [minimizedChatIds, setMinimizedChatIds] = useState<string[]>([]);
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

  // Pareamento.
  const [targetConnectionId, setTargetConnectionId] = useState<string>("");
  const [phone, setPhone] = useState("");
  const [accountType, setAccountType] = useState<"business" | "personal">("business");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingTtl, setPairingTtl] = useState(60);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(0);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);

  useEffect(() => {
    setConversations(data.conversations);
    setTags(data.tags);
    setQuickReplies(data.quickReplies);
    setConnections(data.connections);
    setServiceAvailable(data.serviceAvailable);
  }, [data.conversations, data.tags, data.quickReplies, data.connections, data.serviceAvailable]);

  const markRead = useCallback(
    async (id: string) => {
      if (data.mode !== "supabase") return;
      // Atualização otimista imediata na lista; o servidor confirma via RPC.
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === id && conversation.unread_count !== 0
            ? { ...conversation, unread_count: 0 }
            : conversation,
        ),
      );
      try {
        const unreadCount = await markConversationRead(id);
        // Usa o valor confirmado pelo servidor.
        setConversations((previous) =>
          previous.map((conversation) =>
            conversation.id === id
              ? { ...conversation, unread_count: unreadCount }
              : conversation,
          ),
        );
      } catch {
        // Não manter o zero otimista quando a API falhar ou responder com
        // erro HTTP: o servidor reconcilia o estado persistido.
        router.refresh();
      }
    },
    [data.mode, router],
  );

  // Refs mantêm `fetchMessages` estável: sem isso, cada mensagem recebida
  // recriaria a subscription do Realtime (loop de canais).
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
        setMessagesCache((previous) => ({
          ...previous,
          [id]: older ? mergeMessages(previous[id] ?? [], incoming) : mergeMessages([], incoming),
        }));
        setPageState((previous) => ({
          ...previous,
          [id]: {
            hasMore: body.hasMore === true,
            before: body.nextBefore ?? incoming[0]?.sent_at ?? null,
            beforeId: body.nextBeforeId ?? incoming[0]?.id ?? null,
          },
        }));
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

  useEffect(() => () => {
    if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
  }, []);

  useEffect(() => {
    if (!initialConversationId) return;
    void fetchMessages(initialConversationId);
    void markRead(initialConversationId);
  }, [initialConversationId, fetchMessages, markRead]);

  // Cada chat aberto mantém sua própria assinatura Realtime e fallback.
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;
    const activeIds = openChatIds.filter((id) => !minimizedChatIds.includes(id));
    const cleanups = activeIds.map((id) => {
      const unsubscribe = subscribeConversationRealtime(supabase, id, (message) => {
        setMessagesCache((previous) => ({
          ...previous,
          [id]: mergeMessages(previous[id] ?? [], [message]),
        }));
        if (message.direction === "inbound") void markRead(id);
        scheduleRefresh();
      });
      const timer = window.setInterval(() => void fetchMessages(id, { force: true }), 20_000);
      return () => {
        unsubscribe();
        window.clearInterval(timer);
      };
    });
    return () => cleanups.forEach((cleanup) => cleanup());
  }, [data.mode, openChatIds, minimizedChatIds, scheduleRefresh, fetchMessages, markRead]);

  // Lista lateral sempre atualizada (mensagens, não lidas, etiquetas).
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;

    const channel = supabase
      .channel("dashboard:conversations")
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, () => {
        scheduleRefresh();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => {
        scheduleRefresh();
      })
      .subscribe();

    // Estado das conexões WhatsApp ao vivo (integração de produção): cada
    // conta reflete o próprio status no painel de conexões sem recarregar.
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
  }, [data.mode, scheduleRefresh, router]);

  useEffect(() => {
    if (!pairingExpiresAt) {
      setPairingSecondsLeft(0);
      return;
    }
    const update = () => setPairingSecondsLeft(Math.max(0, Math.ceil((pairingExpiresAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [pairingExpiresAt]);

  // Escape fecha as gavetas (informações e navegação móvel).
  useEffect(() => {
    if (!infoOpen && !mobileNavOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setInfoOpen(false);
      setMobileNavOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [infoOpen, mobileNavOpen]);

  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      setOpenChatIds((previous) => previous.includes(id) ? previous : [...previous, id]);
      setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
      setInfoOpen(false);
      setMobileNavOpen(false);
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead],
  );

  const closeChat = useCallback((id: string) => {
    const remaining = openChatIds.filter((item) => item !== id);
    setOpenChatIds(remaining);
    setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
    const remainingVisible = remaining.filter((item) => !minimizedChatIds.includes(item));
    setSelectedId((current) => current === id ? (remainingVisible[remainingVisible.length - 1] ?? null) : current);
    setInfoOpen(false);
  }, [openChatIds, minimizedChatIds]);

  const minimizeChat = useCallback((id: string) => {
    setMinimizedChatIds((previous) => previous.includes(id) ? previous : [...previous, id]);
    const remainingVisible = openChatIds.filter((item) => item !== id && !minimizedChatIds.includes(item));
    setSelectedId((current) => current === id
      ? (remainingVisible[remainingVisible.length - 1] ?? null)
      : current);
    setInfoOpen(false);
  }, [openChatIds, minimizedChatIds]);

  const restoreChat = useCallback((id: string) => {
    setSelectedId(id);
    setMinimizedChatIds((previous) => previous.filter((item) => item !== id));
    setInfoOpen(false);
  }, []);

  // Envio pelo telefone da conversa (fluxo de produção preservado): POST
  // autenticado na rota da conversa, confirmação pelo serviço Baileys e
  // persistência outbound antes do aceite. Nunca repete envio incerto.
  const handleSendMessage = useCallback(
    async (conversationId: string, text: string) => {
      const response = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        cache: "no-store",
      });
      const result = (await response.json().catch(() => ({}))) as {
        accepted?: boolean;
        error?: string;
      };
      if (!response.ok || result.accepted !== true) {
        throw new Error(result.error || "Não foi possível confirmar o envio.");
      }

      // A rota só confirma depois que o serviço Baileys persistiu a mensagem.
      // Reconciliar imediatamente evita um atraso artificial; nunca reenviar.
      await fetchMessages(conversationId, { force: true });
      router.refresh();
    },
    [fetchMessages, router],
  );

  const handleLogout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      if (supabase) await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }, [router]);

  const openPairing = useCallback((connection?: ConnectionOverview) => {
    setTargetConnectionId(connection?.id ?? "");
    setPhone(connection?.phone_number ?? "");
    setAccountType(connection?.account_type ?? "business");
    setPairingCode(null);
    setPairingExpiresAt(null);
    setPairingError(null);
    setCodeCopied(false);
    setPairingOpen(true);
  }, []);

  const handlePairing = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pairingCode && pairingSecondsLeft > 0) return;
    setPairingLoading(true);
    setPairingError(null);
    setPairingCode(null);
    setPairingExpiresAt(null);
    try {
      const response = await fetch("/api/whatsapp/pairing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          phone,
          accountType,
          ...(targetConnectionId ? { connectionId: targetConnectionId } : {}),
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
      if (result.connectionId) setTargetConnectionId(result.connectionId);
      router.refresh();
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : "Erro ao solicitar o código.");
    } finally {
      setPairingLoading(false);
    }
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
        .filter((phone) => Boolean(phone))
        .sort(),
    [conversations],
  );
  const connectionAlerts = useMemo(
    () => connections.filter((connection) => connection.connection_status === "error").length,
    [connections],
  );

  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const visibleChatIds = openChatIds.filter((id) => !minimizedChatIds.includes(id));
  const minimizedConversations = openChatIds
    .filter((id) => minimizedChatIds.includes(id))
    .map((id) => conversations.find((conversation) => conversation.id === id))
    .filter((conversation): conversation is NonNullable<typeof conversation> => Boolean(conversation));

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

  const handleTagsChanged = useCallback((conversationId: string, tagIds: string[]) => {
    setConversations((previous) => previous.map((conversation) =>
      conversation.id === conversationId ? { ...conversation, tag_ids: tagIds } : conversation,
    ));
    router.refresh();
  }, [router]);

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-canvas">
      {/* Navegação fixa (desktop): dock de ícones */}
      <AppSidebar {...sidebarProps} variant="rail" className="hidden lg:flex" />

      {/* Navegação móvel */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div
            className="absolute inset-0 bg-sidebar/45 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden
          />
          <div className="relative flex h-full animate-slide-in-left">
            <AppSidebar {...sidebarProps} variant="drawer" className="w-[16rem] shadow-drawer" />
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
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onClearFilters={() => setFilters(DEFAULT_FILTERS)}
        />

        <main className="relative z-0 flex min-h-0 flex-1">
          <div
            className={cn(
              "min-w-0 flex-1",
              visibleChatIds.length > 0 ? "hidden xl:flex-[0_0_38%]" : "block",
            )}
          >
            <ConversationBoard
              groups={groups}
              tags={tags}
              selectedId={selectedId}
              onSelect={handleSelect}
              mobileLane={mobileLane}
              onMobileLaneChange={setMobileLane}
            />
          </div>

          {visibleChatIds.length > 0 && (
            <div className="flex min-h-0 min-w-0 flex-1 overflow-x-auto">
              {visibleChatIds.map((chatId) => {
                const conversation = conversations.find((item) => item.id === chatId);
                if (!conversation) return null;
                const chatMessages = messagesCache[chatId] ?? [];
                const chatPage = pageState[chatId];
                const isActive = chatId === selectedId;
                return (
                  <div
                    key={chatId}
                    className={cn(
                      "min-h-0 w-full min-w-[22rem] shrink-0 flex-col border-line xl:flex xl:border-l",
                      isActive ? "flex" : "hidden xl:flex",
                    )}
                    style={{ width: `${100 / visibleChatIds.length}%` }}
                  >
                    <ConversationPanel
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
                      onBack={() => closeChat(chatId)}
                      onClose={() => closeChat(chatId)}
                      onMinimize={() => minimizeChat(chatId)}
                      onToggleInfo={() => {
                        setSelectedId(chatId);
                        setInfoOpen((open) => isActive ? !open : true);
                      }}
                      onLoadOlder={() => void fetchMessages(chatId, { older: true })}
                      onRetry={() => void fetchMessages(chatId, { force: true })}
                      onSendMessage={data.mode === "supabase" ? (text) => handleSendMessage(chatId, text) : undefined}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {!selectedConversation && visibleChatIds.length === 0 && (
            <div className="hidden w-[21.5rem] shrink-0 border-l border-line bg-surface xl:block">
              <CustomerInfoPanel
                conversation={null}
                messages={[]}
                mode={data.mode}
                tags={tags}
                onTagsChanged={() => router.refresh()}
              />
            </div>
          )}
        </main>
      </div>

      {minimizedConversations.length > 0 && (
        <div className="fixed bottom-4 right-4 z-20 flex max-w-[min(92vw,42rem)] flex-wrap items-center justify-end gap-2">
          {minimizedConversations.map((conversation) => (
            <div key={conversation.id} className="flex max-w-[min(92vw,20rem)] items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 shadow-drawer">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-subtle">Conversa minimizada</p>
                <p className="truncate text-[13px] font-semibold text-ink">{conversation.customer_name}</p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => restoreChat(conversation.id)}>Reabrir</Button>
              <Button size="sm" variant="ghost" onClick={() => closeChat(conversation.id)}>Fechar</Button>
            </div>
          ))}
        </div>
      )}

      {/* Gaveta de informações do cliente */}
      {selectedConversation && visibleChatIds.includes(selectedConversation.id) && infoOpen && (
        <div id="customer-info-drawer" className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Informações do cliente">
          <div
            className="absolute inset-0 bg-sidebar/30 backdrop-blur-[1px] animate-fade-in"
            onClick={() => setInfoOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 right-0 w-[21.5rem] max-w-[92vw] animate-slide-left border-l border-line bg-surface shadow-drawer">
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
        onChanged={() => router.refresh()}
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

      <Modal
        open={pairingOpen}
        onClose={() => setPairingOpen(false)}
        title="Conectar WhatsApp"
        description="Cada número usa uma conexão e uma sessão próprias. Parear um número não afeta os outros."
        icon={<SmartphoneIcon className="h-4 w-4" />}
        size="md"
        footer={
          <>
            <span className="mr-auto max-w-xs text-[11px] leading-4 text-ink-subtle">
              Código temporário. Se falhar, repita com o mesmo número e a mesma conexão.
            </span>
            <Button variant="ghost" size="sm" onClick={() => setPairingOpen(false)}>
              Fechar
            </Button>
          </>
        }
      >
        <form onSubmit={handlePairing} className="space-y-4">
          {connections.length > 0 && (
            <Field
              label="Conexão"
              htmlFor="pairing-connection"
              hint="Selecione a conexão existente ou escolha “Outro número” para cadastrar pelo telefone."
            >
              <Select
                id="pairing-connection"
                value={targetConnectionId}
                onChange={(event) => {
                  const next = event.target.value;
                  setTargetConnectionId(next);
                  const connection = connections.find((item) => item.id === next);
                  if (connection) {
                    setPhone(connection.phone_number);
                    setAccountType(connection.account_type);
                  } else {
                    setPhone("");
                  }
                  setPairingCode(null);
                  setPairingExpiresAt(null);
                  setPairingError(null);
                }}
                options={[
                  { value: "", label: "Outro número (criar/reutilizar pelo telefone)" },
                  ...connections.map((connection) => ({
                    value: connection.id,
                    label: `${prettyPhone(connection.phone_number)} · ${
                      CONNECTION_STATUS_LABELS[connection.connection_status]
                    }`,
                  })),
                ]}
                className="w-full"
              />
            </Field>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tipo de conta" htmlFor="whatsapp-account-type">
              <Select
                id="whatsapp-account-type"
                value={accountType}
                disabled={Boolean(targetConnectionId)}
                onChange={(event) =>
                  setAccountType(event.target.value === "personal" ? "personal" : "business")
                }
                options={[
                  { value: "business", label: "WhatsApp Business" },
                  { value: "personal", label: "WhatsApp pessoal" },
                ]}
                className="w-full"
              />
            </Field>

            <Field
              label="Número da conta"
              htmlFor="whatsapp-phone"
              hint={targetConnectionId ? "Número cadastrado nesta conexão." : "Brasileiros sem DDI recebem +55."}
            >
              <TextInput
                id="whatsapp-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={24}
                readOnly={Boolean(targetConnectionId)}
                value={phone}
                onChange={(event) => setPhone(event.target.value.replace(/[^\d+\s().-]/g, ""))}
                placeholder="+55 47 99616-2721"
                className="tabular-nums read-only:bg-raised read-only:text-ink-muted"
              />
            </Field>
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={
              pairingLoading ||
              (Boolean(pairingCode) && pairingSecondsLeft > 0) ||
              phone.replace(/\D/g, "").length < 8 ||
              phone.replace(/\D/g, "").length > 15
            }
          >
            {pairingLoading
              ? "Gerando código…"
              : pairingCode && pairingSecondsLeft > 0
                ? "Código válido — insira no aparelho"
                : "Gerar código de pareamento"}
          </Button>
        </form>

        {pairingError && (
          <Alert tone="danger" className="mt-4" title="Não foi possível gerar o código">
            {pairingError}
          </Alert>
        )}

        {pairingCode && (
          <div className="mt-4 overflow-hidden rounded-panel border border-accent-ring bg-accent-soft/60">
            <div className="flex items-start justify-between gap-3 px-4 pt-3.5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-accent-strong/80">
                  Código de pareamento
                </p>
                <p className="mt-1 text-[11.5px] text-accent-strong/70">
                  {pairingSecondsLeft > 0
                    ? `Expira em ${String(Math.floor(pairingSecondsLeft / 60)).padStart(2, "0")}:${String(
                        pairingSecondsLeft % 60,
                      ).padStart(2, "0")}`
                    : "Expirado — gere um novo código"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyCode()}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-control px-2.5 py-1.5 text-[11.5px] font-medium transition-colors",
                  codeCopied
                    ? "bg-success text-white"
                    : "bg-white/70 text-accent-strong hover:bg-white",
                )}
              >
                <CopyIcon className="h-3.5 w-3.5" />
                {codeCopied ? "Copiado" : "Copiar"}
              </button>
            </div>

            <p className="mt-2 select-all px-4 font-mono text-[26px] font-semibold tracking-[0.22em] text-accent-strong">
              {pairingCode}
            </p>

            <div className="mt-2 h-1 w-full bg-accent-ring/50">
              <div
                className="h-full bg-accent transition-[width] duration-1000 ease-linear"
                style={{ width: `${Math.max(0, Math.min(100, (pairingSecondsLeft / pairingTtl) * 100))}%` }}
              />
            </div>

            <ol className="space-y-1.5 px-4 py-3 text-[11.5px] leading-5 text-accent-strong/90">
              <li className="flex gap-2">
                <span className="font-semibold">1.</span> Abra o WhatsApp no aparelho deste número.
              </li>
              <li className="flex gap-2">
                <span className="font-semibold">2.</span> Aparelhos conectados → Conectar um aparelho.
              </li>
              <li className="flex gap-2">
                <span className="font-semibold">3.</span> Escolha “Conectar com número de telefone” e digite o
                código acima.
              </li>
            </ol>
          </div>
        )}

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-faint">
          <PhoneIcon className="h-3 w-3" />
          O código aparece apenas para administradores da organização e nunca é registrado em log.
        </p>
      </Modal>
    </div>
  );
}
