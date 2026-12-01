"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { DashboardData, Message } from "@/lib/types";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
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
  const [selectedId, setSelectedId] = useState<string | null>(
    initialConversationId,
  );
  const [messagesCache, setMessagesCache] = useState<Record<string, Message[]>>(
    {},
  );
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);

  const fetchMessages = useCallback(async (id: string) => {
    if (messagesCache[id]) return;
    setLoadingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/conversations/${id}/messages`, {
        cache: "no-store",
      });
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

  // Carrega as mensagens da conversa inicial.
  useEffect(() => {
    if (initialConversationId) {
      fetchMessages(initialConversationId);
    }
  }, [initialConversationId, fetchMessages]);

  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      setInfoOpen(false);
      fetchMessages(id);
    },
    [fetchMessages],
  );

  const handleBack = useCallback(() => {
    setSelectedId(null);
  }, []);

  const handleLogout = useCallback(async () => {
    if (isSupabaseConfigured()) {
      const supabase = createClient();
      if (supabase) await supabase.auth.signOut();
    }
    router.push("/login");
    router.refresh();
  }, [router]);

  const selectedConversation =
    data.conversations.find((c) => c.id === selectedId) ?? null;
  const messages = selectedId ? (messagesCache[selectedId] ?? []) : [];

  return (
    <div className="flex h-screen flex-col bg-slate-100">
      {/* Barra superior */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
            <MessageSquareIcon className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold text-slate-900">Conversas</span>
          {data.mode === "demo" && <Badge variant="warning">Demonstração</Badge>}
        </div>
        <div className="flex items-center gap-3">
          {data.userEmail && (
            <span className="hidden text-sm text-slate-500 sm:inline">
              {data.userEmail}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={handleLogout}>
            <LogoutIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Sair</span>
          </Button>
        </div>
      </header>

      {/* Área principal */}
      <main className="flex flex-1 overflow-hidden">
        <div
          className={cn(
            "w-full flex-col border-r border-slate-200 sm:flex sm:w-80 lg:w-96",
            selectedId ? "hidden sm:flex" : "flex",
          )}
        >
          <ConversationList
            conversations={data.conversations}
            sellers={data.sellers}
            selectedId={selectedId}
            onSelect={handleSelect}
          />
        </div>

        <div
          className={cn(
            "flex-1 flex-col",
            selectedId ? "flex" : "hidden sm:flex",
          )}
        >
          <MessageViewer
            conversation={selectedConversation}
            messages={messages}
            loading={loadingId === selectedId && !messages.length}
            error={error}
            mode={data.mode}
            infoOpen={infoOpen}
            onBack={handleBack}
            onToggleInfo={() => setInfoOpen((o) => !o)}
          />
        </div>

        <div
          className={cn(
            "fixed inset-y-0 right-0 z-40 w-80 max-w-[85vw] border-l border-slate-200 bg-white shadow-xl transition-transform",
            infoOpen
              ? "flex translate-x-0 flex-col"
              : "hidden translate-x-full",
            "lg:static lg:z-auto lg:w-80 lg:max-w-none lg:shadow-none lg:translate-x-0 lg:flex",
          )}
        >
          <CustomerInfoPanel
            conversation={selectedConversation}
            messages={messages}
            mode={data.mode}
          />
        </div>
      </main>

      {infoOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/20 lg:hidden"
          onClick={() => setInfoOpen(false)}
        />
      )}
    </div>
  );
}
