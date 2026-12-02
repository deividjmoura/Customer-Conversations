"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface LivingHeadlineProps {
  text: string;
  className?: string;
}

interface WordCenter {
  x: number;
  y: number;
}

const PROXIMITY_RADIUS = 180;
const BASE_WEIGHT = 680;

/**
 * Título vivo exclusivo da hero da landing page (Seção 8.2.1):
 * - Entrada única escalonada palavra por palavra em Bricolage Grotesque variável
 *   ('wght' 420 -> 680, 'wdth' 96 -> 100 em 520ms, atraso 35ms/palavra);
 * - Resposta sutil por proximidade do cursor em desktop (pointer: fine),
 *   limitada a 1 rAF por frame e raio de 180px ('wght' 620..740);
 * - Em prefers-reduced-motion: reduce ou pointer: coarse, renderiza estático
 *   diretamente em 'wght' 680, 'wdth' 100 sem nenhum listener de ponteiro.
 */
export function LivingHeadline({ text, className }: LivingHeadlineProps) {
  const words = useMemo(() => text.trim().split(/\s+/), [text]);
  const containerRef = useRef<HTMLHeadingElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const centersRef = useRef<WordCenter[]>([]);
  const rafRef = useRef<number | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const [entered, setEntered] = useState(false);
  const [staticMode, setStaticMode] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setEntered(true);
      setStaticMode(true);
      return;
    }

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(pointer: fine)").matches;

    if (reducedMotion) {
      setStaticMode(true);
      setEntered(true);
      return;
    }

    setStaticMode(!finePointer);
    const entranceFrame = window.requestAnimationFrame(() => {
      setEntered(true);
    });

    if (!finePointer) {
      return () => window.cancelAnimationFrame(entranceFrame);
    }

    const measureCenters = () => {
      centersRef.current = wordRefs.current.map((span) => {
        if (!span) return { x: 0, y: 0 };
        const rect = span.getBoundingClientRect();
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        };
      });
    };

    // Aguarda conclusão da animação de entrada antes de ativar modulação por ponteiro.
    const readyTimer = window.setTimeout(measureCenters, 620);

    const flushFrame = () => {
      rafRef.current = null;
      const pointer = pointerRef.current;
      wordRefs.current.forEach((span, idx) => {
        if (!span) return;
        if (!pointer) {
          span.style.transition =
            "font-variation-settings 260ms cubic-bezier(0.2, 0.8, 0.2, 1)";
          span.style.fontVariationSettings = `'wght' ${BASE_WEIGHT}, 'wdth' 100`;
          return;
        }
        const center = centersRef.current[idx];
        if (!center) return;
        const dist = Math.hypot(pointer.x - center.x, pointer.y - center.y);
        if (dist >= PROXIMITY_RADIUS) {
          span.style.transition =
            "font-variation-settings 180ms cubic-bezier(0.2, 0.8, 0.2, 1)";
          span.style.fontVariationSettings = "'wght' 620, 'wdth' 100";
        } else {
          const proximity = 1 - dist / PROXIMITY_RADIUS;
          const eased = proximity * proximity * (3 - 2 * proximity);
          const weight = Math.round(620 + eased * 120); // 620..740
          span.style.transition = "font-variation-settings 80ms linear";
          span.style.fontVariationSettings = `'wght' ${weight}, 'wdth' 100`;
        }
      });
    };

    const scheduleFlush = () => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(flushFrame);
    };

    const element = containerRef.current;
    if (!element) {
      window.clearTimeout(readyTimer);
      return () => window.cancelAnimationFrame(entranceFrame);
    }

    const onPointerEnter = () => measureCenters();
    const onPointerMove = (event: PointerEvent) => {
      pointerRef.current = { x: event.clientX, y: event.clientY };
      scheduleFlush();
    };
    const onPointerLeave = () => {
      pointerRef.current = null;
      scheduleFlush();
    };

    element.addEventListener("pointerenter", onPointerEnter, { passive: true });
    element.addEventListener("pointermove", onPointerMove, { passive: true });
    element.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("resize", measureCenters, { passive: true });

    return () => {
      window.cancelAnimationFrame(entranceFrame);
      window.clearTimeout(readyTimer);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      element.removeEventListener("pointerenter", onPointerEnter);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("resize", measureCenters);
    };
  }, [words.length]);

  return (
    <h1
      ref={containerRef}
      aria-label={text}
      className={cn(
        "font-display text-[clamp(2.2rem,4.5vw,3.65rem)] leading-[1.06] tracking-[-0.026em] text-ink",
        className,
      )}
    >
      {words.map((word, index) => (
        <span key={`${word}-${index}`} aria-hidden="true" className="inline">
          <span
            ref={(node) => {
              wordRefs.current[index] = node;
            }}
            className="inline-block"
            style={
              staticMode
                ? { fontVariationSettings: `'wght' ${BASE_WEIGHT}, 'wdth' 100` }
                : {
                    fontVariationSettings: entered
                      ? `'wght' ${BASE_WEIGHT}, 'wdth' 100`
                      : "'wght' 420, 'wdth' 96",
                    opacity: entered ? 1 : 0.72,
                    transition: `font-variation-settings 520ms cubic-bezier(0.2, 0.8, 0.2, 1) ${
                      index * 35
                    }ms, opacity 380ms cubic-bezier(0.2, 0.8, 0.2, 1) ${index * 35}ms`,
                  }
            }
          >
            {word}
          </span>
          {index < words.length - 1 ? " " : ""}
        </span>
      ))}
    </h1>
  );
}
