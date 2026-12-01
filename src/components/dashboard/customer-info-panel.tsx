"use client";

import type { ConversationSummary, Message } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, CONVERSATION_STATUS_LABELS } from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { formatFullDateTime } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  InfoIcon,
  PhoneIcon,
  UsersIcon,
} from "@/components/ui/icons";

interface CustomerInfoPanelProps {
  conversation: ConversationSummary | null;
  messages: Message[];
  mode: "supabase" | "demo";
}

const STATUS_VARIANT: Record<string, "brand" | "warning" | "success" | "neutral"> = {
  open: "brand",
  pending: "warning",
  resolved: "success",
  closed: "neutral",
};

const CONN_VARIANT: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  connected: "success",
  disconnected: "neutral",
  pending: "warning",
  error: "danger",
};

function InfoRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
        {label}
      </span>
      <span className="text-right text-sm text-slate-700">{children}</span>
    </div>
  );
}

export function CustomerInfoPanel({
  conversation,
  messages,
  mode,
}: CustomerInfoPanelProps) {
  if (!conversation) {
    return (
      <div className="hidden h-full flex-col bg-white lg:flex" />
    );
  }

  const firstInteraction = messages[0]?.sent_at ?? null;

  return (
    <aside className="hidden h-full flex-col overflow-y-auto bg-white lg:flex">
      <div className="border-b border-slate-200 p-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Informações do cliente
        </h3>
      </div>

      <div className="flex flex-col items-center gap-3 border-b border-slate-200 p-6 text-center">
        <Avatar
          name={conversation.customer_name}
          src={conversation.customer_avatar}
          size="xl"
        />
        <div>
          <p className="text-base font-semibold text-slate-900">
            {conversation.customer_name}
          </p>
          <p className="mt-0.5 flex items-center justify-center gap-1 text-sm text-slate-500">
            <PhoneIcon className="h-3.5 w-3.5" />
            {formatPhone(conversation.customer_phone)}
          </p>
        </div>
        {mode === "demo" && (
          <Badge variant="warning">Dados fictícios</Badge>
        )}
      </div>

      <div className="divide-y divide-slate-100 px-4 py-2">
        <InfoRow label="Vendedor">
          <span className="inline-flex items-center gap-2">
            <UsersIcon className="h-4 w-4 text-slate-400" />
            {conversation.seller_name}
          </span>
        </InfoRow>
        <InfoRow label="Conexão">
          <span className="inline-flex items-center gap-2">
            {formatPhone(conversation.connection_phone)}
            <Badge variant="neutral">
              {ACCOUNT_TYPE_LABELS[conversation.connection_type]}
            </Badge>
          </span>
        </InfoRow>
        <InfoRow label="Status da conexão">
          <Badge variant={CONN_VARIANT[conversation.connection_status]}>
            {conversation.connection_status}
          </Badge>
        </InfoRow>
        <InfoRow label="Status da conversa">
          <Badge variant={STATUS_VARIANT[conversation.status]}>
            {CONVERSATION_STATUS_LABELS[conversation.status]}
          </Badge>
        </InfoRow>
        <InfoRow label="Última interação">
          {formatFullDateTime(conversation.last_message_at)}
        </InfoRow>
        <InfoRow label="Primeira interação">
          {formatFullDateTime(firstInteraction)}
        </InfoRow>
        <InfoRow label="Mensagens">
          <span className="font-medium text-slate-900">
            {conversation.message_count}
          </span>
        </InfoRow>
      </div>

      {/* Área preparada para o CRM (dados futuros) */}
      <div className="mt-auto border-t border-slate-200 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
          <InfoIcon className="h-3.5 w-3.5" />
          Dados do CRM (em breve)
        </div>
        <div className="space-y-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-sm text-slate-400">
          <p>Tags, negócio, valor e localização serão preenchidos por uma integração de CRM futura.</p>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-md bg-white px-2 py-0.5 text-xs text-slate-400 ring-1 ring-slate-200">
              Tags
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-xs text-slate-400 ring-1 ring-slate-200">
              Negócio
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-xs text-slate-400 ring-1 ring-slate-200">
              Origem
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}
