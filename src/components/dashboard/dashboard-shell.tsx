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
  const [messagesCache, setMessagesCache] = useState<Record<string, Message[]>>({});
  const [pageState, setPageState] = useState<Record<string, PageState>>({});
  // Já nasce carregando a conversa inicial: evita piscar "sem mensagens".
  const [loadingId, setLoadingId] = useState<string | null>(initialConversationId);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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
        await fetch(`/api/conversations/${id}/read`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
      } catch {
        // Leitura é idempotente; o próximo refresh reconcilia o contador.
      }
    },
    [data.mode],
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

      if (older) setLoadingOlder(true);
      else setLoadingId(id);
      setError(null);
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
        setError(err instanceof Error ? err.message : "Erro desconhecido.");
      } finally {
        setLoadingId(null);
        setLoadingOlder(false);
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
    }, 600);
  }, [router]);

  useEffect(() => () => {
    if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
  }, []);

  useEffect(() => {
    if (!initialConversationId) return;
    void fetchMessages(initialConversationId);
    void markRead(initialConversationId);
  }, [initialConversationId, fetchMessages, markRead]);

  // Mensagens novas da conversa aberta (Realtime).
  useEffect(() => {
    if (data.mode !== "supabase" || !selectedId) return;
    const supabase = createClient();
    if (!supabase) return;

    const unsubscribeMessages = subscribeConversationRealtime(supabase, selectedId, (message) => {
      setMessagesCache((previous) => ({
        ...previous,
        [selectedId]: mergeMessages(previous[selectedId] ?? [], [message]),
      }));
      if (message.direction === "inbound") void markRead(selectedId);
      scheduleRefresh();
    });

    // Fallback para quedas transitórias do Realtime.
    const fallbackTimer = window.setInterval(() => {
      void fetchMessages(selectedId, { force: true });
    }, 20_000);

    return () => {
      unsubscribeMessages();
      window.clearInterval(fallbackTimer);
    };
  }, [data.mode, selectedId, scheduleRefresh, fetchMessages, markRead]);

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
      setInfoOpen(false);
      setChatMinimized(false);
      setMobileNavOpen(false);
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead],
  );

  // Envio pelo telefone da conversa (fluxo de produção preservado): POST
  // autenticado na rota da conversa, confirmação pelo serviço Baileys e
  // persistência outbound antes do aceite. Nunca repete envio incerto.
  const handleSendMessage = useCallback(
    async (text: string) => {
      if (!selectedId) throw new Error("Selecione uma conversa antes de enviar.");
      const response = await fetch(`/api/conversations/${selectedId}/messages`, {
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

      // O Baileys persiste a mensagem pelo próprio messages.upsert. Aguardar
      // uma pequena janela e recarregar; nunca reenviar por segurança.
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      await fetchMessages(selectedId, { force: true });
      router.refresh();
    },
    [selectedId, fetchMessages, router],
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
  const messages = selectedId ? messagesCache[selectedId] ?? [] : [];
  const currentPage = selectedId ? pageState[selectedId] : undefined;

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
      {/* Navegação fixa (desktop) */}
      <AppSidebar
        {...sidebarProps}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
        className="hidden lg:flex"
      />

      {/* Navegação móvel */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div
            className="absolute inset-0 bg-sidebar/45 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden
          />
          <div className="relative flex h-full animate-slide-in-left">
            <AppSidebar
              {...sidebarProps}
              collapsed={false}
              onToggleCollapse={() => undefined}
              className="w-[16rem] shadow-drawer"
            />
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
          isAdmin={data.isAdmin}
          mode={data.mode}
          connectionAlerts={connectionAlerts}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenPairing={() => openPairing()}
          onOpenConnections={() => setConnectionsOpen(true)}
          onClearFilters={() => setFilters(DEFAULT_FILTERS)}
        />

        <main className="relative z-0 flex min-h-0 flex-1">
          <div
            className={cn(
              "min-w-0 flex-1",
              selectedId && !chatMinimized ? "hidden xl:block" : "block",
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

          {selectedConversation && !chatMinimized && (
            <div className="flex min-h-0 w-full flex-col border-line xl:w-[30rem] xl:border-l 2xl:w-[34rem]">
              <ConversationPanel
                conversation={selectedConversation}
                messages={messages}
                tags={tags}
                quickReplies={quickReplies}
                loading={loadingId === selectedId && messages.length === 0}
                loadingOlder={loadingOlder}
                hasMore={currentPage?.hasMore === true}
                error={error}
                mode={data.mode}
                infoOpen={infoOpen}
                onBack={() => { setSelectedId(null); setChatMinimized(false); }}
                onMinimize={() => { setInfoOpen(false); setChatMinimized(true); }}
                onToggleInfo={() => setInfoOpen((open) => !open)}
                onLoadOlder={() => {
                  if (selectedId) void fetchMessages(selectedId, { older: true });
                }}
                onRetry={() => {
                  if (selectedId) void fetchMessages(selectedId, { force: true });
                }}
                onSendMessage={data.mode === "supabase" ? handleSendMessage : undefined}
              />
            </div>
          )}

          {!selectedConversation && (
            <div className="hidden w-[21rem] shrink-0 border-l border-line bg-surface xl:block">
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

      {selectedConversation && chatMinimized && (
        <div className="fixed bottom-4 right-4 z-20 flex max-w-[min(92vw,24rem)] items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 shadow-drawer">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-subtle">Conversa minimizada</p>
            <p className="truncate text-[13px] font-semibold text-ink">{selectedConversation.customer_name}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setChatMinimized(false)}>Reabrir</Button>
          <Button size="sm" variant="ghost" onClick={() => { setSelectedId(null); setChatMinimized(false); }}>Fechar</Button>
        </div>
      )}

      {/* Gaveta de informações do cliente */}
      {selectedConversation && !chatMinimized && infoOpen && (
        <div id="customer-info-drawer" className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Informações do cliente">
          <div
            className="absolute inset-0 bg-sidebar/30 backdrop-blur-[1px] animate-fade-in"
            onClick={() => setInfoOpen(false)}
            aria-hidden
          />
          <div className="absolute inset-y-0 right-0 w-[21.5rem] max-w-[92vw] animate-slide-left border-l border-line bg-surface shadow-drawer">
            <CustomerInfoPanel
              conversation={selectedConversation}
              messages={messages}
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
