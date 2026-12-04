"use client";

import { useId, useMemo, useState, type ComponentProps } from "react";
import { FileText, Image, Link2 } from "lucide-react";
import { AttachmentCard } from "./conversation-panel";
import { CustomerInfoPanel } from "./customer-info-panel";
import { cn } from "@/lib/utils";

export type ContactInfoProps = ComponentProps<typeof CustomerInfoPanel>;
/** CRM and tag mutations stay inside the existing RLS-aware panel. Resources are explicitly page-scoped. */
export function ContactInfo(props: ContactInfoProps) {
  const resourceId = useId();
  const [tab, setTab] = useState<"media" | "links" | "docs">("media");
  const resources = useMemo(() => {
    const media = props.messages.filter((m) => ["image", "video", "audio"].includes(m.message_type));
    const docs = props.messages.filter((m) => m.message_type === "document");
    const links = props.messages.flatMap((m) => (m.content?.match(/https?:\/\/[^\s<>]+/g) ?? []).map((url) => ({ id: `${m.id}:${url}`, url })));
    return { media, docs, links };
  }, [props.messages]);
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
    <div id={`${resourceId}-panel`} role="tabpanel" aria-labelledby={`${resourceId}-tab-${tab}`} className="mt-2 min-w-0">
      {!resources[tab].length ? (
        <p className="py-3 text-xs text-ink-3">Nenhum item nas mensagens carregadas.</p>
      ) : (
        <div className="relative min-w-0">
          <div data-testid={`contact-resource-scroll-${tab}`} className="flex max-w-full min-w-0 gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-2 [scrollbar-width:thin] [touch-action:pan-x_pan-y]">
            {tab === "links" ? resources.links.map((link) => (
              <a key={link.id} href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}
                className="flex h-20 w-[220px] shrink-0 items-center overflow-hidden rounded-md border border-line bg-surface-2 p-3 text-xs text-primary hover:bg-surface-2">
                <span className="line-clamp-3 break-all">{link.url}</span>
              </a>
            )) : resources[tab].map((message) => (
              <div key={message.id} className="w-[220px] shrink-0 overflow-hidden rounded-md border border-line px-2 py-2">
                <p className="mb-1 truncate text-xs text-ink-2" title={message.media_filename || "Anexo"}>{message.media_filename || "Anexo"}</p>
                <AttachmentCard message={message} outbound={false} />
              </div>
            ))}
          </div>
          {resources[tab].length > 1 && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-surface to-transparent" />}
        </div>
      )}
    </div>
  </section>;
  return <CustomerInfoPanel {...props} resourcesSlot={resourcesSlot} />;
}
