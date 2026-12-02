"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ConnectionOverview, DashboardData, Message } from "@/lib/types";
import { CONNECTION_STATUS_LABELS } from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { subscribeConversationRealtime } from "@/lib/whatsapp/realtime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LogoutIcon, MessageSquareIcon } from "@/components/ui/icons";
import { ConversationList } from "./conversation-list";
import { MessageViewer } from "./message-viewer";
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

  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [messagesCache, setMessagesCache] = useState<Record<string, Message[]>>({});
  const [pageState, setPageState] = useState<Record<string, PageState>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [tagFilter, setTagFilter] = useState<string | null>(null);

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
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(0);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  useEffect(() => {
    setConversations(data.conversations);
    setTags(data.tags);
    setQuickReplies(data.quickReplies);
    setConnections(data.connections);
    setServiceAvailable(data.serviceAvailable);
  }, [data.conversations, data.tags, data.quickReplies, data.connections, data.serviceAvailable]);

  const markRead = useCallback(async (id: string) => {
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
  }, [data.mode]);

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

    const fallbackTimer = window.setInterval(() => scheduleRefresh(), 20_000);
    return () => {
      void supabase.removeChannel(channel);
      window.clearInterval(fallbackTimer);
    };
  }, [data.mode, scheduleRefresh]);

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

  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      setInfoOpen(false);
      void fetchMessages(id);
      void markRead(id);
    },
    [fetchMessages, markRead],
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
      setPairingExpiresAt(Date.now() + Math.max(1, expires) * 1000);
      if (result.connectionId) setTargetConnectionId(result.connectionId);
      router.refresh();
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : "Erro ao solicitar o código.");
    } finally {
      setPairingLoading(false);
    }
  };

  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const messages = selectedId ? messagesCache[selectedId] ?? [] : [];
  const currentPage = selectedId ? pageState[selectedId] : undefined;
  const organizationId = data.organizationId;

  const connectionAlerts = useMemo(
    () => connections.filter((connection) => connection.connection_status === "error").length,
    [connections],
  );

  return (
    <div className="flex h-screen flex-col bg-slate-100">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
            <MessageSquareIcon className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-slate-900">Conversas</span>
          {data.mode === "demo" && <Badge variant="warning">Demonstração</Badge>}
        </div>
        <div className="flex items-center gap-2">
          {data.mode === "supabase" && (
            <>
              {data.isAdmin && (
                <Button size="sm" onClick={() => openPairing()}>
                  Conectar WhatsApp
                </Button>
              )}
              {data.isAdmin && (
                <Button size="sm" variant="secondary" onClick={() => setConnectionsOpen(true)}>
                  Conexões
                  {connectionAlerts > 0 && (
                    <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">
                      {connectionAlerts}
                    </span>
                  )}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setTagsOpen(true)}>
                Etiquetas
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setQuickRepliesOpen(true)}>
                Respostas
              </Button>
            </>
          )}
          {data.userEmail && <span className="hidden text-sm text-slate-500 lg:inline">{data.userEmail}</span>}
          <Button variant="ghost" size="sm" onClick={handleLogout}>
            <LogoutIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Sair</span>
          </Button>
        </div>
      </header>

      <main className="flex flex-1 overflow-hidden">
        <div className={cn("w-full flex-col border-r border-slate-200 sm:flex sm:w-80 lg:w-96", selectedId ? "hidden sm:flex" : "flex")}>
          <ConversationList
            conversations={conversations}
            sellers={data.sellers}
            tags={tags}
            selectedId={selectedId}
            tagFilter={tagFilter}
            onSelect={handleSelect}
            onTagFilterChange={setTagFilter}
          />
        </div>
        <div className={cn("flex-1 flex-col", selectedId ? "flex" : "hidden sm:flex")}>
          <MessageViewer
            conversation={selectedConversation}
            messages={messages}
            quickReplies={quickReplies}
            loading={loadingId === selectedId && !messages.length}
            loadingOlder={loadingOlder}
            hasMore={currentPage?.hasMore === true}
            error={error}
            mode={data.mode}
            infoOpen={infoOpen}
            onBack={() => setSelectedId(null)}
            onToggleInfo={() => setInfoOpen((open) => !open)}
            onLoadOlder={() => {
              if (selectedId) void fetchMessages(selectedId, { older: true });
            }}
          />
        </div>
        <div className={cn("fixed inset-y-0 right-0 z-40 w-80 max-w-[85vw] border-l border-slate-200 bg-white shadow-xl transition-transform", infoOpen ? "flex translate-x-0 flex-col" : "hidden translate-x-full", "lg:static lg:z-auto lg:w-80 lg:max-w-none lg:shadow-none lg:translate-x-0 lg:flex")}>
          <CustomerInfoPanel
            conversation={selectedConversation}
            messages={messages}
            mode={data.mode}
            tags={tags}
            onTagsChanged={() => router.refresh()}
          />
        </div>
      </main>

      {infoOpen && <div className="fixed inset-0 z-30 bg-black/20 lg:hidden" onClick={() => setInfoOpen(false)} />}

      {connectionsOpen && (
        <ConnectionsPanel
          open
          connections={connections}
          serviceAvailable={serviceAvailable}
          onClose={() => setConnectionsOpen(false)}
          onPair={(connection) => {
            setConnectionsOpen(false);
            openPairing(connection);
          }}
          onChanged={() => router.refresh()}
        />
      )}

      <TagManager
        open={tagsOpen}
        organizationId={organizationId}
        tags={tags}
        onClose={() => setTagsOpen(false)}
        onChanged={() => router.refresh()}
      />

      <QuickReplyManager
        open={quickRepliesOpen}
        organizationId={organizationId}
        quickReplies={quickReplies}
        onClose={() => setQuickRepliesOpen(false)}
        onChanged={() => router.refresh()}
      />

      {pairingOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="pairing-title">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="pairing-title" className="text-lg font-semibold text-slate-900">Conectar WhatsApp</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Cada número usa uma conexão e uma sessão próprias. O pareamento de um número não afeta os outros.
                </p>
              </div>
              <button type="button" onClick={() => setPairingOpen(false)} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">✕</button>
            </div>

            <form onSubmit={handlePairing} className="mt-5 space-y-4">
              {connections.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700" htmlFor="pairing-connection">Conexão</label>
                  <select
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
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  >
                    <option value="">Outro número (criar/reutilizar conexão pelo telefone)</option>
                    {connections.map((connection) => (
                      <option key={connection.id} value={connection.id}>
                        {formatPhone(connection.phone_number)} · {CONNECTION_STATUS_LABELS[connection.connection_status]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="whatsapp-account-type">Tipo de conta</label>
                <select
                  id="whatsapp-account-type"
                  value={accountType}
                  disabled={Boolean(targetConnectionId)}
                  onChange={(event) => setAccountType(event.target.value === "personal" ? "personal" : "business")}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50"
                >
                  <option value="business">WhatsApp Business</option>
                  <option value="personal">WhatsApp pessoal</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700" htmlFor="whatsapp-phone">Número da conta WhatsApp</label>
                <input
                  id="whatsapp-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={24}
                  readOnly={Boolean(targetConnectionId)}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value.replace(/[^\d+\s().-]/g, ""))}
                  placeholder="+55 47 99616-2721 ou 4796162721"
                  aria-describedby="whatsapp-phone-help"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 read-only:bg-slate-50"
                />
                <p id="whatsapp-phone-help" className="mt-1 text-xs text-slate-500">
                  {targetConnectionId
                    ? "Número cadastrado nesta conexão. Para conectar um número novo, escolha “Outro número”."
                    : "Aceita número nacional ou internacional. Números brasileiros sem código do país recebem +55. O cadastro existente do mesmo número é reutilizado."}
                </p>
              </div>

              <Button
                type="submit"
                disabled={
                  pairingLoading ||
                  (Boolean(pairingCode) && pairingSecondsLeft > 0) ||
                  phone.replace(/\D/g, "").length < 8 ||
                  phone.replace(/\D/g, "").length > 15
                }
                className="w-full"
              >
                {pairingLoading
                  ? "Gerando código..."
                  : pairingCode && pairingSecondsLeft > 0
                    ? "Código válido"
                    : "Gerar código de pareamento"}
              </Button>
            </form>

            {pairingError && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{pairingError}</p>}

            {pairingCode && (
              <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center">
                <p className="text-sm font-medium text-emerald-900">Seu código de pareamento</p>
                <p className="mt-2 font-mono text-3xl font-bold tracking-[0.2em] text-emerald-950">{pairingCode}</p>
                <p className="mt-2 text-sm font-semibold text-emerald-900">
                  {pairingSecondsLeft > 0
                    ? `Validade: ${Math.floor(pairingSecondsLeft / 60)}:${String(pairingSecondsLeft % 60).padStart(2, "0")} — digite agora`
                    : "Este código expirou. Gere um novo código."}
                </p>
                <p className="mt-3 text-left text-sm leading-6 text-emerald-900">
                  WhatsApp → Aparelhos conectados → Conectar um aparelho → Conectar com número de telefone. Digite o código acima.
                </p>
              </div>
            )}

            <p className="mt-4 text-xs leading-5 text-slate-500">
              O código é temporário. Se o pareamento falhar, repita com o mesmo número e a mesma conexão — não crie outra
              conexão e não apague credenciais.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
