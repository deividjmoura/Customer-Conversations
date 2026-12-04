"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Foca ao abrir/ativar um chat; o perfil suspende e desfoca sem reabrir o teclado ao fechar. */
export function ConversationComposerFocus({
  conversationId,
  active = true,
  suspended = false,
  children,
}: {
  conversationId: string;
  active?: boolean;
  suspended?: boolean;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const suspendedRef = useRef(suspended);

  useLayoutEffect(() => {
    suspendedRef.current = suspended;
  }, [suspended]);

  useLayoutEffect(() => {
    if (!active || suspendedRef.current) return;
    containerRef.current?.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, [conversationId, active]);

  useLayoutEffect(() => {
    if (!suspended) return;
    const container = containerRef.current;
    const focused = document.activeElement;
    if (container && focused instanceof HTMLTextAreaElement && container.contains(focused)) {
      focused.blur();
    }
  }, [suspended]);

  return <div ref={containerRef} className="shrink-0">{children}</div>;
}
