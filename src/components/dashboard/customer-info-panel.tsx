"use client";

import { useState } from "react";
import type { ConversationSummary, ConversationTag, Message } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, CONNECTION_STATUS_LABELS, CONVERSATION_STATUS_LABELS } from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { formatFullDateTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  InfoIcon,
  PhoneIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { TagChip } from "./tag-chips";

interface CustomerInfoPanelProps {
  conversation: ConversationSummary | null;
  messages: Message[];
  mode: "supabase" | "demo";
  tags: ConversationTag[];
  onTagsChanged: () => void;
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
  tags,
  onTagsChanged,
}: CustomerInfoPanelProps) {
  const [selectedTag, setSelectedTag] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);

  if (!conversation) {
    return <div className="hidden h-full flex-col bg-white lg:flex" />;
  }

  const firstInteraction = messages[0]?.sent_at ?? null;
  const attachedIds = conversation.tag_ids ?? [];
  const attachedTags = tags.filter((tag) => attachedIds.includes(tag.id));
  const availableTags = tags.filter((tag) => !attachedIds.includes(tag.id));

  const mutateTags = async (operation: "attach" | "detach", tagId: string) => {
    if (mode !== "supabase") return;
    const supabase = createClient();
    if (!supabase) return;
    setTagBusy(true);
    setTagError(null);
    try {
      const { error } =
        operation === "attach"
          ? await supabase.from("conversation_tag_links").insert({
              conversation_id: conversation.id,
              tag_id: tagId,
              organization_id: conversation.organization_id,
            })
          : await supabase
              .from("conversation_tag_links")
              .delete()
              .eq("conversation_id", conversation.id)
              .eq("tag_id", tagId);
      // 23505 = vínculo já existente: o estado desejado já está aplicado.
      if (error && error.code !== "23505") {
        setTagError("Não foi possível atualizar as etiquetas desta conversa.");
        return;
      }
      setSelectedTag("");
      onTagsChanged();
    } finally {
      setTagBusy(false);
    }
  };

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
            {CONNECTION_STATUS_LABELS[conversation.connection_status]}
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

      <div className="border-t border-slate-200 p-4">
        <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">
          Etiquetas
        </div>
        <div className="flex flex-wrap gap-1.5">
          {attachedTags.length === 0 && (
            <span className="text-xs text-slate-400">Nenhuma etiqueta nesta conversa.</span>
          )}
          {attachedTags.map((tag) => (
            <TagChip
              key={tag.id}
              tag={tag}
              onRemove={() => void mutateTags("detach", tag.id)}
            />
          ))}
        </div>
        {mode === "supabase" && (
          <div className="mt-3 flex items-center gap-2">
            <select
              aria-label="Etiqueta para adicionar"
              value={selectedTag}
              onChange={(event) => setSelectedTag(event.target.value)}
              disabled={tagBusy || availableTags.length === 0}
              className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
            >
              <option value="">
                {availableTags.length === 0 ? "Todas as etiquetas aplicadas" : "Adicionar etiqueta…"}
              </option>
              {availableTags.map((tag) => (
                <option key={tag.id} value={tag.id}>
                  {tag.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedTag || tagBusy}
              onClick={() => void mutateTags("attach", selectedTag)}
              className={cn(
                "rounded-lg px-2 py-1.5 text-xs font-medium",
                selectedTag && !tagBusy
                  ? "bg-brand-600 text-white hover:bg-brand-700"
                  : "bg-slate-100 text-slate-400",
              )}
            >
              Aplicar
            </button>
          </div>
        )}
        {tagError && <p role="alert" className="mt-2 text-xs text-rose-600">{tagError}</p>}
      </div>

      <div className="mt-auto border-t border-slate-200 p-4">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
          <InfoIcon className="h-3.5 w-3.5" />
          Dados do CRM
        </div>
        <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-xs text-slate-400">
          Negócio, valor e origem continuam fora do escopo desta versão.
        </p>
      </div>
    </aside>
  );
}
