"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { DashboardData, Message, WhatsAppConnection } from "@/lib/types";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { subscribeConversationRealtime } from "@/lib/whatsapp/realtime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LogoutIcon, MessageSquareIcon } from "@/components/ui/icons";
import { ConversationList } from "./conversation-list";
import { MessageViewer } from "./message-viewer";
import { CustomerInfoPanel } from "./customer-info-panel";

interface DashboardShellProps {
  data: DashboardData;
  initialConversationId: string | null;
}

export function DashboardShell({
  data,
  initialConversationId,
}: DashboardShellProps) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId);
  const [messagesCache, setMessagesCache] = useState<Record<string, Message[]>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [connections, setConnections] = useState<WhatsAppConnection[]>([]);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [accountType, setAccountType] = useState<"business" | "personal">("business");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(0);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);

  const fetchMessages = useCallback(async (id: string, force = false) => {
    if (!force && messagesCache[id]) return;
    setLoadingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${id}/messages`, { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Erro ao carregar mensagens.");
      }
      const body = (await res.json()) as { messages: Message[] };
      setMessagesCache((prev) => ({ ...prev, [id]: body.messages }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro desconhecido.");
    } finally {
      setLoadingId(null);
    }
  }, [messagesCache]);

  useEffect(() => {
    if (initialConversationId) fetchMessages(initialConversationId);
  }, [initialConversationId, fetchMessages]);

  // Subscribe to new messages for the open conversation. The old polling only
  // refreshed Server Component props; it did not invalidate this client cache.
  useEffect(() => {
    if (data.mode !== "supabase" || !selectedId) return;
    const supabase = createClient();
    if (!supabase) return;

    const unsubscribeMessages = subscribeConversationRealtime(
      supabase,
      selectedId,
      (message) => {
        setMessagesCache((previous) => {
          const current = previous[selectedId] ?? [];
          if (current.some((item) => item.id === message.id)) return previous;
          return {
            ...previous,
            [selectedId]: [...current, message].sort(
              (a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at),
            ),
          };
        });
        router.refresh();
      },
    );

    // Fallback for transient Realtime disconnects; explicitly reload messages.
    const fallbackTimer = window.setInterval(() => {
      void fetchMessages(selectedId, true);
    }, 20_000);

    return () => {
      unsubscribeMessages();
      window.clearInterval(fallbackTimer);
    };
  }, [data.mode, selectedId, router, fetchMessages]);

  // Keep the sidebar live even when no conversation is currently selected.
  useEffect(() => {
    if (data.mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;

    const refreshConnections = async () => {
      const { data, error } = await supabase
        .from("whatsapp_connections")
        .select("*")
        .order("created_at", { ascending: true });
      if (!error) setConnections((data ?? []) as WhatsAppConnection[]);
    };

    void refreshConnections();
    const conversationChannel = supabase
      .channel("dashboard:conversations")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations" },
        () => router.refresh(),
      )
      .subscribe();
    const connectionChannel = supabase
      .channel("dashboard:whatsapp-connections")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "whatsapp_connections" },
        () => { void refreshConnections(); },
      )
      .subscribe();

    const fallbackTimer = window.setInterval(() => {
      router.refresh();
      void refreshConnections();
    }, 15_000);
    return () => {
      void supabase.removeChannel(conversationChannel);
      void supabase.removeChannel(connectionChannel);
      window.clearInterval(fallbackTimer);
    };
  }, [data.mode, router]);

  useEffect(() => {
    if (!pairingExpiresAt) {
      setPairingSecondsLeft(0);
      return;
    }
    const updateCountdown = () => {
      setPairingSecondsLeft(Math.max(0, Math.ceil((pairingExpiresAt - Date.now()) / 1000)));
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [pairingExpiresAt]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setInfoOpen(false);
    fetchMessages(id);
  }, [fetchMessages]);

  const handleBack = useCallback(() => setSelectedId(null), []);

  const handleLogout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      if (supabase) await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }, [router]);

  const handlePairing = useCallback(async (event: import("react").FormEvent<HTMLFormElement>) => {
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
        body: JSON.stringify({ phone, accountType }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        const base = result.error || "Não foi possível gerar o código.";
        const businessHint =
          accountType === "business"
            ? " Algumas contas WhatsApp Business estão falhando no pareamento (erro 516 no servidor). Se o problema persistir, tente com uma conta pessoal ou aguarde atualização do Baileys."
            : "";
        throw new Error(base + businessHint);
      }
      setPairingCode(result.code);
      const expiresInSeconds = typeof result.expiresInSeconds === "number" && Number.isFinite(result.expiresInSeconds)
        ? Math.max(1, Math.floor(result.expiresInSeconds))
        : 60;
      setPairingExpiresAt(Date.now() + expiresInSeconds * 1000);
    } catch (err) {
      setPairingError(err instanceof Error ? err.message : "Erro ao solicitar o código.");
    } finally {
      setPairingLoading(false);
    }
  }, [phone, accountType, pairingCode, pairingSecondsLeft]);

  const handleSendMessage = useCallback(async (text: string) => {
    if (!selectedId) throw new Error("Selecione uma conversa antes de enviar.");
    const response = await fetch(`/api/conversations/${selectedId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.accepted !== true) {
      throw new Error(result.error || "Não foi possível confirmar o envio.");
    }

    // Baileys persists the outgoing message from its messages.upsert event.
    // Refresh after a short settling window; never retry an uncertain send.
    await new Promise((resolve) => window.setTimeout(resolve, 700));
    await fetchMessages(selectedId, true);
    router.refresh();
  }, [selectedId, fetchMessages, router]);

  const selectedConversation = data.conversations.find((c) => c.id === selectedId) ?? null;
  const messages = selectedId ? (messagesCache[selectedId] ?? []) : [];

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
        {data.mode === "supabase" && connections.length > 0 && (
          <details className="relative hidden md:block">
            <summary className="cursor-pointer list-none rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
              {connections.length} {connections.length === 1 ? "telefone conectado" : "telefones cadastrados"}
            </summary>
            <div className="absolute right-0 top-10 z-40 min-w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
              {connections.map((connection) => (
                <div key={connection.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-xs">
                  <span className="font-medium text-slate-700">{connection.phone_number}</span>
                  <span className={cn(
                    "rounded-full px-2 py-1",
                    connection.connection_status === "connected"
                      ? "bg-emerald-50 text-emerald-700"
                      : connection.connection_status === "error"
                        ? "bg-rose-50 text-rose-700"
                        : "bg-slate-100 text-slate-500",
                  )}>
                    {connection.connection_status === "connected" ? "Conectado" :
                      connection.connection_status === "pending" ? "Pendente" :
                        connection.connection_status === "error" ? "Erro" : "Desconectado"}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="flex items-center gap-3">
          {data.mode === "supabase" && data.isAdmin && (
            <Button size="sm" onClick={() => { setPairingOpen(true); setPairingError(null); setPairingCode(null); setPairingExpiresAt(null); }}>
              Conectar WhatsApp
            </Button>
          )}
          {data.userEmail && <span className="hidden text-sm text-slate-500 sm:inline">{data.userEmail}</span>}
          <Button variant="ghost" size="sm" onClick={handleLogout}>
            <LogoutIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Sair</span>
          </Button>
        </div>
      </header>

      <main className="flex flex-1 overflow-hidden">
        <div className={cn("w-full flex-col border-r border-slate-200 sm:flex sm:w-80 lg:w-96", selectedId ? "hidden sm:flex" : "flex")}>
          <ConversationList conversations={data.conversations} selectedId={selectedId} onSelect={handleSelect} />
        </div>
        <div className={cn("flex-1 flex-col", selectedId ? "flex" : "hidden sm:flex")}>
          <MessageViewer conversation={selectedConversation} messages={messages} loading={loadingId === selectedId && !messages.length} error={error} mode={data.mode} infoOpen={infoOpen} onBack={handleBack} onToggleInfo={() => setInfoOpen((o) => !o)} onSendMessage={handleSendMessage} />
        </div>
        <div className={cn("fixed inset-y-0 right-0 z-40 w-80 max-w-[85vw] border-l border-slate-200 bg-white shadow-xl transition-transform", infoOpen ? "flex translate-x-0 flex-col" : "hidden translate-x-full", "lg:static lg:z-auto lg:w-80 lg:max-w-none lg:shadow-none lg:translate-x-0 lg:flex")}>
          <CustomerInfoPanel conversation={selectedConversation} messages={messages} mode={data.mode} />
        </div>
      </main>

      {infoOpen && <div className="fixed inset-0 z-30 bg-black/20 lg:hidden" onClick={() => setInfoOpen(false)} />}

      {pairingOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="pairing-title">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="pairing-title" className="text-lg font-semibold text-slate-900">Conectar WhatsApp</h2>
                <p className="mt-1 text-sm text-slate-500">Informe o número da conta que será vinculada.</p>
              </div>
              <button type="button" onClick={() => setPairingOpen(false)} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">✕</button>
            </div>
            <form onSubmit={handlePairing} className="mt-5 space-y-4">
              <label className="block text-sm font-medium text-slate-700" htmlFor="whatsapp-account-type">Tipo de conta</label>
              <select id="whatsapp-account-type" value={accountType} onChange={(event) => setAccountType(event.target.value === "personal" ? "personal" : "business")} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
                <option value="business">WhatsApp Business</option>
                <option value="personal">WhatsApp pessoal</option>
              </select>
              {accountType === "business" && (
                <p className="-mt-2 text-xs text-amber-700">Algumas contas Business estão com falha temporária no pareamento (erro 516). Se o celular mostrar “Não foi possível conectar o dispositivo”, tente uma conta pessoal ou aguarde correção do Baileys.</p>
              )}
              <label className="block text-sm font-medium text-slate-700" htmlFor="whatsapp-phone">Número da conta WhatsApp</label>
              <input id="whatsapp-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={24} value={phone} onChange={(event) => setPhone(event.target.value.replace(/[^\d+\s().-]/g, ""))} placeholder="+55 47 99616-2721 ou 4796162721" aria-describedby="whatsapp-phone-help" className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
              <p id="whatsapp-phone-help" className="-mt-2 text-xs text-slate-500">Aceita número nacional ou internacional, com ou sem formatação. Números brasileiros sem código do país recebem +55 automaticamente.</p>
              <Button type="submit" disabled={pairingLoading || (Boolean(pairingCode) && pairingSecondsLeft > 0) || phone.replace(/\D/g, "").length < 8 || phone.replace(/\D/g, "").length > 15} className="w-full">
                {pairingLoading ? "Gerando código..." : pairingCode && pairingSecondsLeft > 0 ? "Código válido" : "Gerar código de pareamento"}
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
                {pairingSecondsLeft > 0 && (
                  <p className="mt-2 text-sm font-semibold text-emerald-900">Digite este código no WhatsApp em até 40 segundos. Gerar outro invalida este.</p>
                )}
                <p className="mt-3 text-left text-sm leading-6 text-emerald-900">WhatsApp → Aparelhos conectados → Conectar um aparelho → Conectar com número de telefone. Digite o código acima.</p>
              </div>
            )}
            <p className="mt-4 text-xs leading-5 text-slate-500">O código é temporário. Não compartilhe com ninguém. Esta integração apenas recebe e exibe mensagens.</p>
          </div>
        </div>
      )}
    </div>
  );
}
