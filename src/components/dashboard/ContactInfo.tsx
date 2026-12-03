"use client";

import { useId, useMemo, useState, type ComponentProps } from "react";
import { Download, FileText, Image, Link2, ShieldBan, Trash2 } from "lucide-react";
import { AttachmentCard } from "./conversation-panel";
import { CustomerInfoPanel } from "./customer-info-panel";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export type ContactInfoProps = ComponentProps<typeof CustomerInfoPanel>;
/** CRM and tag mutations stay inside the existing RLS-aware panel. Resources are explicitly page-scoped. */
export function ContactInfo(props: ContactInfoProps) {
  const resourceId = useId();
  const [tab, setTab] = useState<"media" | "links" | "docs">("media");
  const [exportError, setExportError] = useState<string | null>(null);
  const resources = useMemo(() => {
    const media = props.messages.filter((m) => ["image", "video", "audio"].includes(m.message_type));
    const docs = props.messages.filter((m) => m.message_type === "document");
    const links = props.messages.flatMap((m) => (m.content?.match(/https?:\/\/[^\s<>]+/g) ?? []).map((url) => ({ id: `${m.id}:${url}`, url })));
    return { media, docs, links };
  }, [props.messages]);
  const exportLoaded = () => {
    if (!props.conversation) return;
    try {
      const data = { scope: "loaded_messages_only", conversation_id: props.conversation.id, connection_id: props.conversation.whatsapp_connection_id,
        exported_at: new Date().toISOString(), loaded: props.messages.length, total: props.conversation.message_count,
        messages: props.messages.map(({ id, direction, content, sent_at, message_type, status }) => ({ id, direction, content, sent_at, message_type, status })) };
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = `conversa-${props.conversation.id}.json`;
      anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setExportError("Não foi possível exportar o histórico carregado."); }
  };
  const resourcesSlot = <section className="border-t border-line p-5">
    <h3 className="mb-1 text-body font-medium text-ink">Mídia, links e documentos</h3>
    <p className="mb-3 text-xs leading-5 text-ink-3">Somente mensagens carregadas. Carregue páginas anteriores para ver mais.</p>
    <div className="flex gap-1" role="tablist" aria-label="Recursos compartilhados">
      {([{ id: "media", title: "Mídia", Icon: Image }, { id: "links", title: "Links", Icon: Link2 }, { id: "docs", title: "Docs", Icon: FileText }] as const).map(({ id, title, Icon }) =>
        <button key={id} id={`${resourceId}-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`${resourceId}-panel`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const tabs = ["media", "links", "docs"] as const;
            const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[2] : tabs[(tabs.indexOf(id) + (event.key === "ArrowRight" ? 1 : 2)) % 3];
            setTab(next); document.getElementById(`${resourceId}-tab-${next}`)?.focus();
          }}
          className={cn("flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-2 text-xs", tab === id ? "bg-primary-tint text-primary" : "text-ink-2 hover:bg-surface-2")}>
          <Icon className="h-3.5 w-3.5" />{title} <span className="tabular-nums">{resources[id].length}</span>
        </button>)}
    </div>
    <div id={`${resourceId}-panel`} role="tabpanel" aria-labelledby={`${resourceId}-tab-${tab}`} className="mt-2 max-h-48 overflow-y-auto">
      {!resources[tab].length && <p className="py-3 text-xs text-ink-3">Nenhum item nas mensagens carregadas.</p>}
      {tab === "links" ? resources.links.map((link) => <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" className="block truncate rounded p-2 text-xs text-primary hover:bg-surface-2">{link.url}</a>)
        : resources[tab].map((message) => <div key={message.id} className="border-b border-line py-2">
          <p className="mb-1 truncate text-xs text-ink-2">{message.media_filename || "Anexo"}</p>
          <AttachmentCard message={message} outbound={false} />
        </div>)}
    </div>
  </section>;
  const actionsSlot = <section className="space-y-3 border-t border-line p-5">
    <Button variant="secondary" size="sm" className="w-full" onClick={exportLoaded} disabled={!props.messages.length}><Download className="h-4 w-4" />Exportar histórico carregado</Button>
    {exportError && <p role="alert" className="text-xs text-danger">{exportError}</p>}
    <div className="flex gap-2">
      <button disabled title="O serviço não expõe uma operação de bloqueio" className="flex flex-1 items-center justify-center gap-1 rounded-md border border-line p-2 text-xs text-ink-3 disabled:cursor-not-allowed disabled:opacity-60"><ShieldBan className="h-4 w-4" />Bloquear</button>
      <button disabled title="Exclusão de conversa não habilitada; use arquivamento" className="flex flex-1 items-center justify-center gap-1 rounded-md border border-line p-2 text-xs text-ink-3 disabled:cursor-not-allowed disabled:opacity-60"><Trash2 className="h-4 w-4" />Excluir</button>
    </div>
    <p className="text-xs leading-5 text-ink-3">Bloqueio e exclusão não estão habilitados nesta integração. Para retirar da caixa de entrada sem perder o histórico, arquive a conversa.</p>
  </section>;
  return <CustomerInfoPanel {...props} resourcesSlot={resourcesSlot} actionsSlot={actionsSlot} />;
}
