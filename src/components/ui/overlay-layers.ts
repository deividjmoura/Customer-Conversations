"use client";

import type { RefObject } from "react";

/**
 * Registro compartilhado das superfícies flutuantes abertas (diálogos modais e
 * popovers). Um único listener global de `keydown` em fase de captura decide
 * quem consome Escape/Tab: sempre a camada do TOPO da pilha.
 *
 * Resolve o empilhamento real do produto:
 * - TagManager/QuickReplyManager abrindo ConfirmDialog sobre um Dialog já
 *   aberto (antes, o modal externo fechava primeiro no Escape e o foco
 *   vazava para ele no Tab);
 * - Select/DropdownMenu dentro de um diálogo (antes, o Escape fechava o
 *   diálogo inteiro em vez de só o menu/listbox);
 * - gavetas do shell que ouviam Escape em paralelo (agora respeitam
 *   `defaultPrevented` e nunca são atingidas, pois o evento é consumido aqui).
 */

export const FOCUSABLE =
  'a[href], video[controls], audio[controls], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface OverlayLayer {
  kind: "dialog" | "popover";
  panelRef: RefObject<HTMLElement | null>;
  /** Fecha a camada com a política de foco dela (chamado só para o topo). */
  onEscape: () => void;
}

const overlayLayers: OverlayLayer[] = [];

function handleOverlayLayerKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const top = overlayLayers[overlayLayers.length - 1];
  if (!top) return;

  if (event.key === "Escape") {
    // Consome o evento: nada abaixo do topo deve reagir a um Escape que já
    // fechou a superfície ativa.
    event.preventDefault();
    event.stopImmediatePropagation();
    top.onEscape();
    return;
  }

  if (event.key !== "Tab" || top.kind !== "dialog") return;
  const panel = top.panelRef.current;
  if (!panel) return;
  const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (node) => node.offsetParent !== null,
  );
  if (nodes.length === 0) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];

  if (!panel.contains(document.activeElement)) {
    // Foco escapou do diálogo ativo (empilhamento/portal): devolve ao topo.
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/** Registra a camada e instala o listener global na primeira abertura. */
export function pushOverlayLayer(layer: OverlayLayer) {
  overlayLayers.push(layer);
  if (overlayLayers.length === 1) {
    document.addEventListener("keydown", handleOverlayLayerKeyDown, true);
  }
}

/** Remove a camada e desinstala o listener global quando a pilha esvazia. */
export function popOverlayLayer(layer: OverlayLayer) {
  const index = overlayLayers.indexOf(layer);
  if (index >= 0) overlayLayers.splice(index, 1);
  if (overlayLayers.length === 0) {
    document.removeEventListener("keydown", handleOverlayLayerKeyDown, true);
  }
}
