"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ConversationSummary, ConversationTag, Message } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, CONNECTION_STATUS_LABELS } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { conversationDisplayName } from "./display-name";
import { formatFullDateTime, formatShortDate } from "@/lib/format";
import { connectionTone } from "@/lib/status";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/inputs";
import { Popover } from "@/components/ui/popover";
import { CheckIcon, CopyIcon, PlusIcon, XIcon } from "@/components/ui/icons";
import { LAGOM_TAG_DOT, TagChip } from "./tag-chips";
import { CustomerCrmSection } from "./customer-crm-section";

interface CustomerInfoPanelProps {
  conversation: ConversationSummary | null;
  messages: Message[];
  mode: "supabase" | "demo";
  tags: ConversationTag[];
  onTagsChanged: (conversationId: string, tagIds: string[]) => void;
  onConversationChanged?: () => void;
  onClose?: () => void;
  resourcesSlot?: React.ReactNode;
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <dt className="shrink-0 text-aux text-ink-3">{label}</dt>
      <dd className="min-w-0 text-right text-aux font-medium text-ink">{children}</dd>
    </div>
  );
}

export function CustomerInfoPanel({
  conversation,
  messages,
  mode,
  tags,
  onTagsChanged,
  onConversationChanged = () => undefined,
  onClose, resourcesSlot,
}: CustomerInfoPanelProps) {
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [messageCount, setMessageCount] = useState<number | null>(conversation?.message_count ?? null);
  const [messageCountLoading, setMessageCountLoading] = useState(false);

  useEffect(() => {
    if (!conversation || mode !== "supabase" || typeof conversation.message_count === "number") {
      setMessageCount(conversation?.message_count ?? null);
      setMessageCountLoading(false);
      return;
    }

    const controller = new AbortController();
    setMessageCount(null);
    setMessageCountLoading(true);
    void fetch(`/api/conversations/${encodeURIComponent(conversation.id)}/messages?countOnly=1`, {
      cache: "no-store",
      headers: { "x-whatsapp-connection-id": conversation.whatsapp_connection_id },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Message count unavailable");
        const payload = await response.json() as { count?: unknown };
        if (typeof payload.count !== "number" || !Number.isFinite(payload.count)) {
          throw new Error("Invalid message count");
        }
        setMessageCount(payload.count);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessageCount(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setMessageCountLoading(false);
      });

    return () => controller.abort();
  }, [conversation?.id, conversation?.whatsapp_connection_id, conversation?.message_count, mode]);

  const pickerContainerRef = useRef<HTMLDivElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);

  const attachedIds = useMemo(() => conversation?.tag_ids ?? [], [conversation?.tag_ids]);
  const attachedTags = useMemo(
    () => tags.filter((tag) => attachedIds.includes(tag.id)),
    [tags, attachedIds],
  );
  const availableTags = useMemo(() => {
    const unattached = tags.filter((tag) => !attachedIds.includes(tag.id));
    const q = tagQuery.trim().toLowerCase();
    if (!q) return unattached;
    return unattached.filter((tag) => tag.name.toLowerCase().includes(q));
  }, [tags, attachedIds, tagQuery]);

  if (!conversation) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-surface px-6">
        <p className="max-w-[14rem] text-center text-aux leading-6 text-ink-3">
          Selecione uma conversa para ver os dados do contato, da conexão e as etiquetas.
        </p>
      </div>
    );
  }

  const firstInteraction = messages[0]?.sent_at ?? conversation.created_at;
  const inboundCount = messages.filter((item) => item.direction === "inbound").length;
  const outboundCount = messages.filter((item) => item.direction === "outbound").length;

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
      const nextTagIds =
        operation === "attach"
          ? Array.from(new Set([...attachedIds, tagId]))
          : attachedIds.filter((id) => id !== tagId);
      setTagPickerOpen(false);
      setTagQuery("");
      onTagsChanged(conversation.id, nextTagIds);
    } catch {
      setTagError("Falha de comunicação ao atualizar as etiquetas. Tente novamente.");
    } finally {
      setTagBusy(false);
    }
  };

  const chatType = conversation.chat_type ?? "direct";

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(conversation.customer_phone);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // sem clipboard: nada é prometido
    }
  };

  const tagsSection = (
    <section className="border-t border-line p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-body font-semibold text-ink">Etiquetas</h3>
        {attachedTags.length > 0 && <span className="count-badge">{attachedTags.length}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {attachedTags.length === 0 && mode !== "supabase" && (
          <p className="text-aux text-ink-3">Nenhuma etiqueta aplicada.</p>
        )}

        {attachedTags.map((tag) => (
          <TagChip
            key={tag.id}
            tag={tag}
            disabled={tagBusy}
            onRemove={mode === "supabase" ? () => void mutateTags("detach", tag.id) : undefined}
          />
        ))}

        {mode === "supabase" && (
          <div ref={pickerContainerRef} className="relative">
            <button
              ref={pickerTriggerRef}
              type="button"
              disabled={tagBusy || tags.length === attachedTags.length}
              onClick={() => setTagPickerOpen((open) => !open)}
              title={
                tags.length === 0
                  ? "Cadastre etiquetas no menu lateral primeiro"
                  : tags.length === attachedTags.length
                    ? "Todas as etiquetas já estão aplicadas"
                    : "Adicionar etiqueta"
              }
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-line-strong px-2.5 text-caption font-semibold text-ink-2 transition-colors hover:border-primary hover:bg-primary-tint hover:text-primary",
                "disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              <PlusIcon className="h-3 w-3" />
              Adicionar etiqueta
            </button>

            <Popover
              open={tagPickerOpen}
              onClose={() => {
                setTagPickerOpen(false);
                setTagQuery("");
              }}
              anchorRef={pickerContainerRef}
              triggerRef={pickerTriggerRef}
              align="left"
              role="dialog"
              aria-label="Adicionar etiqueta"
              className="w-64 p-2"
            >
              <SearchInput
                value={tagQuery}
                onChange={setTagQuery}
                placeholder="Filtrar etiquetas"
                label="Filtrar etiquetas"
                className="mb-2"
              />
              <div className="max-h-48 overflow-y-auto">
                {availableTags.length === 0 ? (
                  <p className="px-2 py-3 text-center text-aux text-ink-3">
                    Nenhuma etiqueta disponível.
                  </p>
                ) : (
                  availableTags.map((tag) => {
                    const dotClass = LAGOM_TAG_DOT[tag.color] ?? LAGOM_TAG_DOT.slate;
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        disabled={tagBusy}
                        onClick={() => void mutateTags("attach", tag.id)}
                        className="flex h-9 w-full items-center gap-2.5 rounded-control px-2.5 text-left text-body text-ink hover:bg-surface-2"
                      >
                        <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dotClass)} />
                        <span className="truncate font-medium">{tag.name}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </Popover>
          </div>
        )}
      </div>

      {tagError && (
        <p role="alert" className="mt-2.5 text-aux font-medium text-danger">
          {tagError}
        </p>
      )}
    </section>
  );

  return (
    <aside
      className="flex h-full w-full flex-col overflow-hidden bg-surface"
      aria-label="Informações do cliente"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Informações
        </h2>
        {onClose && (
          <IconButton label="Fechar informações" onClick={onClose} size="icon-md">
            <XIcon />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {/* 1. Identidade */}
        <details open className="group/identity px-5 pb-5 pt-4 text-center">
          <summary className="cursor-pointer rounded-md py-2 text-left text-body font-medium text-ink-2 hover:bg-surface-2">Dados do contato</summary>
          <div className="flex flex-col items-center pt-3">
          <Avatar
            name={conversationDisplayName(conversation)}
            src={conversation.customer_avatar}
            size="2xl"
          />
          <p className="mt-3 max-w-full truncate font-display text-lg font-semibold tracking-tight text-ink">
            {conversationDisplayName(conversation)}
          </p>

          <div className="mt-1 inline-flex flex-wrap items-center justify-center gap-2">
            {chatType === "direct" ? (
              <>
                <span className="whitespace-nowrap text-body tabular-nums text-ink-2">
                  {prettyPhone(conversation.customer_phone)}
                </span>
                <button
              type="button"
              onClick={() => void copyPhone()}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-caption font-semibold transition-colors",
                copied
                  ? "border-ok-border bg-ok-tint text-ok"
                  : "border-line bg-surface-2 text-ink-2 hover:border-line-strong hover:text-ink",
              )}
            >
              {copied ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5" />
                  Copiado
                </>
              ) : (
                <>
                  <CopyIcon className="h-3.5 w-3.5" />
                  Copiar
                </>
              )}
                </button>
              </>
            ) : (
              <span className="text-body text-ink-2">
                {chatType === "group" ? "Grupo do WhatsApp" : "Lista de transmissão"}
              </span>
            )}
          </div>
          </div>
        </details>

        {resourcesSlot}
        {/* 2. Status + 3. Etiquetas + 4. Notas internas */}
        <CustomerCrmSection
          conversation={conversation}
          mode={mode}
          onChanged={onConversationChanged}
          tagsSlot={tagsSection}
        />

        {/* 5. Conexão e histórico */}
        <section className="border-t border-line p-5">
          <h3 className="mb-2 text-body font-semibold text-ink">
            Conexão e histórico
          </h3>
          <dl className="divide-y divide-line">
            <InfoRow label="Vendedor responsável">{conversation.seller_name}</InfoRow>
            <InfoRow label="Conta">
              <span className="whitespace-nowrap tabular-nums">
                {ACCOUNT_TYPE_LABELS[conversation.connection_type]} ·{" "}
                {prettyPhone(conversation.connection_phone)}
              </span>
            </InfoRow>
            <InfoRow label="Estado da conta">
              <StatusPill
                tone={connectionTone(conversation.connection_status)}
                label={CONNECTION_STATUS_LABELS[conversation.connection_status]}
              />
            </InfoRow>
            <InfoRow label="Início">
              <span className="tabular-nums">{formatShortDate(firstInteraction)}</span>
            </InfoRow>
            <InfoRow label="Última mensagem">
              <span className="tabular-nums">{formatFullDateTime(conversation.last_message_at)}</span>
            </InfoRow>
            <InfoRow label="Mensagens trocadas">
              <span className="tabular-nums">
                {messageCountLoading ? "Carregando…" : messageCount ?? "—"}
                {messages.length > 0
                  ? ` (${inboundCount} recebidas · ${outboundCount} enviadas)`
                  : ""}
              </span>
            </InfoRow>
          </dl>
        </section>
      </div>
    </aside>
  );
}
