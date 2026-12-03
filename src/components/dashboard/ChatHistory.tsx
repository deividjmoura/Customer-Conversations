"use client";

import type { ComponentProps } from "react";
import { Laptop, LockKeyhole } from "lucide-react";
import { ConversationPanel } from "./conversation-panel";

export type ChatHistoryProps = ComponentProps<typeof ConversationPanel> | { empty: true };
/** Architecture boundary only. The existing stream/composer owns pagination, scroll and send state. */
export function ChatHistory(props: ChatHistoryProps) {
  if (!("empty" in props)) return <ConversationPanel {...props} />;
  return <section aria-label="Área de conversa" className="wa-chat-canvas relative hidden min-h-0 min-w-0 flex-1 flex-col items-center justify-center border-b-[6px] border-primary p-8 text-center md:flex">
    <Laptop className="mb-7 h-24 w-24 text-ink-3" strokeWidth={0.8} aria-hidden="true" />
    <h2 className="text-[28px] font-light tracking-tight text-ink">Customer Conversations</h2>
    <p className="mt-3 max-w-sm text-body leading-6 text-ink-2">Suas conversas, em um só lugar.<br />Selecione um atendimento para ver o histórico e continuar a conversa.</p>
    <p className="mt-12 flex max-w-md items-start gap-2 text-xs leading-5 text-ink-3"><LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" />O histórico desta organização é acessível somente aos membros autorizados.</p>
  </section>;
}
