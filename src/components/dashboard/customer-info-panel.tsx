"use client";

import { useState } from "react";
import type { ConversationSummary, ConversationTag, Message } from "@/lib/types";
import {
  ACCOUNT_TYPE_LABELS,
  CONNECTION_STATUS_LABELS,
  CONVERSATION_STATUS_LABELS,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { prettyPhone } from "@/lib/design";
import { formatFullDateTime } from "@/lib/format";
import { connectionTone, conversationTone } from "@/lib/status";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import {
  AtIcon,
  CopyIcon,
  PhoneIcon,
  TagIcon,
  UsersIcon,
  XIcon,
} from "@/components/ui/icons";
import { TagChip } from "./tag-chips";
import { CustomerCrmSection } from "./customer-crm-section";

interface CustomerInfoPanelProps {
  conversation: ConversationSummary | null;
  messages: Message[];
  mode: "supabase" | "demo";
  tags: ConversationTag[];
  onTagsChanged: (conversationId: string, tagIds: string[]) => void;
  onConversationChanged?: () => void;
  onClose?: () => void;
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <span className="shrink-0 text-[11.5px] text-ink-subtle">{label}</span>
      <span className="min-w-0 text-right text-[12.5px] font-medium text-ink">{children}</span>
    </div>
  );
}

function Section({
  title,
  icon,
  children,
  action,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="border-t border-line px-4 py-3.5">
      <div className="mb-1 flex items-center gap-1.5">
        {icon && <span className="text-ink-faint [&_svg]:h-3.5 [&_svg]:w-3.5">{icon}</span>}
        <h3 className="eyebrow flex-1">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function CustomerInfoPanel({
  conversation,
  messages,
  mode,
  tags,
  onTagsChanged,
  onConversationChanged = () => undefined,
  onClose,
}: CustomerInfoPanelProps) {
  const [selectedTag, setSelectedTag] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!conversation) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-surface px-6">
        <p className="max-w-[14rem] text-center text-[12.5px] leading-6 text-ink-subtle">
          Selecione uma conversa para ver os dados do contato, da conexão e as etiquetas.
        </p>
      </div>
    );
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
        setTagError(error.message || "Não foi possível atualizar as etiquetas desta conversa.");
        return;
      }
      const nextTagIds = operation === "attach"
        ? Array.from(new Set([...attachedIds, tagId]))
        : attachedIds.filter((id) => id !== tagId);
      setSelectedTag("");
      onTagsChanged(conversation.id, nextTagIds);
    } catch {
      setTagError("Falha de comunicação ao atualizar as etiquetas. Tente novamente.");
    } finally {
      setTagBusy(false);
    }
  };

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(conversation.customer_phone);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // sem clipboard: nada é prometido
    }
  };

  return (
    <aside className="flex h-full w-full flex-col overflow-hidden bg-surface" aria-label="Informações do cliente">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="flex-1 text-[13px] font-semibold tracking-tight text-ink">
          Informações do cliente
        </h2>
        {onClose && (
          <IconButton label="Fechar informações" onClick={onClose} size="icon-sm">
            <XIcon />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {/* Perfil */}
        <div className="px-4 pb-4 pt-5">
          <div className="flex items-start gap-3">
            <Avatar
              name={conversation.customer_name}
              src={conversation.customer_avatar}
              size="lg"
              statusDot={conversation.connection_status === "connected" ? "online" : "offline"}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold tracking-tight text-ink">
                {conversation.customer_name}
              </p>
              <button
                type="button"
                onClick={() => void copyPhone()}
                className="group mt-0.5 inline-flex items-center gap-1.5 text-[12px] tabular-nums text-ink-muted transition-colors hover:text-ink"
                title="Copiar telefone"
              >
                {prettyPhone(conversation.customer_phone)}
                <span className="text-ink-faint transition-colors group-hover:text-accent">
                  {copied ? <span className="text-[11px] font-medium text-success">copiado</span> : <CopyIcon className="h-3 w-3" />}
                </span>
              </button>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <StatusPill
                  tone={conversationTone(conversation.status)}
                  label={CONVERSATION_STATUS_LABELS[conversation.status]}
                />
                {mode === "demo" && (
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10.5px] font-semibold text-warning ring-1 ring-inset ring-warning/20">
                    Dados fictícios
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <Section title="Atendimento" icon={<UsersIcon />}>
          {/* TODO(vendedores): linha oculta temporariamente — funcionalidade
              "Vendedores" removida da interface. Dados/tipos preservados
              (conversation.seller_name segue no modelo). */}
          <InfoRow label="Mensagens">
            <span className="tabular-nums">{conversation.message_count}</span>
          </InfoRow>
          <InfoRow label="Última interação">{formatFullDateTime(conversation.last_message_at)}</InfoRow>
          <InfoRow label="Primeira interação">{formatFullDateTime(firstInteraction)}</InfoRow>
        </Section>

        <Section title="Conexão" icon={<PhoneIcon />}>
          <InfoRow label="Número">{prettyPhone(conversation.connection_phone)}</InfoRow>
          <InfoRow label="Tipo">{ACCOUNT_TYPE_LABELS[conversation.connection_type]}</InfoRow>
          <InfoRow label="Status">
            <StatusPill
              tone={connectionTone(conversation.connection_status)}
              label={CONNECTION_STATUS_LABELS[conversation.connection_status]}
            />
          </InfoRow>
        </Section>

        <Section title="Etiquetas" icon={<TagIcon />}>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {attachedTags.length === 0 ? (
              <p className="text-[12px] text-ink-subtle">Nenhuma etiqueta aplicada.</p>
            ) : (
              attachedTags.map((tag) => (
                <TagChip
                  key={tag.id}
                  tag={tag}
                  disabled={tagBusy}
                  onRemove={() => void mutateTags("detach", tag.id)}
                />
              ))
            )}
          </div>

          {mode === "supabase" && (
            <div className="mt-2.5 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <select
                  aria-label="Etiqueta para adicionar"
                  value={selectedTag}
                  onChange={(event) => setSelectedTag(event.target.value)}
                  disabled={tagBusy || availableTags.length === 0}
                  className="field h-8 appearance-none py-0 pl-2 pr-7 text-[12px]"
                >
                  <option value="">
                    {availableTags.length === 0 ? "Todas aplicadas" : "Adicionar etiqueta…"}
                  </option>
                  {availableTags.map((tag) => (
                    <option key={tag.id} value={tag.id}>
                      {tag.name}
                    </option>
                  ))}
                </select>
                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint [&_svg]:h-3 [&_svg]:w-3">
                  <TagIcon />
                </span>
              </div>
              <Button
                size="sm"
                className="h-8 px-2.5"
                disabled={!selectedTag || tagBusy}
                onClick={() => void mutateTags("attach", selectedTag)}
              >
                Aplicar
              </Button>
            </div>
          )}
          {tagError && (
            <p role="alert" className="mt-2 text-[11.5px] font-medium text-danger">
              {tagError}
            </p>
          )}
        </Section>

<CustomerCrmSection conversation={conversation} mode={mode} onChanged={onConversationChanged} />

        <div className="border-t border-line px-4 py-3">
          <p className={cn("flex items-center gap-1.5 text-[11px] text-ink-faint")}>
            <AtIcon className="h-3 w-3" />
            Identificador da conversa
          </p>
          <p className="mt-1 truncate font-mono text-[10.5px] text-ink-subtle" title={conversation.id}>
            {conversation.id}
          </p>
        </div>
      </div>
    </aside>
  );
}
