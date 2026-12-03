"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Foca apenas ao abrir/ativar um chat, nunca a cada mensagem ou atualização. */
export function ConversationComposerFocus({
  conversationId,
  active = true,
  children,
}: {
  conversationId: string;
  active?: boolean;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!active) return;
    containerRef.current?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, [conversationId, active]);

  return <div ref={containerRef} className="shrink-0">{children}</div>;
}
