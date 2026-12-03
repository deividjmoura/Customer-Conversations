"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { Dialog } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";

/** Reutiliza a URL autenticada/assinada do histórico; nunca abre bucket público. */
export function ExpandableMedia({
  src,
  kind,
  alt,
  filename,
  isGif = false,
  outbound = false,
  onError,
}: {
  src: string;
  kind: "image" | "video";
  alt: string;
  filename?: string | null;
  isGif?: boolean;
  outbound?: boolean;
  onError?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const previewRef = useRef<HTMLVideoElement>(null);
  const label = kind === "image" ? "imagem" : "vídeo";

  const open = () => {
    previewRef.current?.pause();
    setExpanded(true);
  };
  const close = () => {
    setExpanded(false);
    if (isGif) void previewRef.current?.play()?.catch(() => undefined);
  };
  const handleError = () => {
    setExpanded(false);
    onError?.();
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label={`Ampliar ${label}`}
        aria-haspopup="dialog"
        className="block w-full cursor-zoom-in overflow-hidden rounded-md bg-surface-2 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        {kind === "image" ? (
          <Image
            src={src}
            alt={alt}
            width={640}
            height={480}
            unoptimized
            onError={handleError}
            className={cn("h-auto max-h-80 w-full object-contain", !outbound && "media-dim")}
          />
        ) : (
          <span className="relative block">
            <video
              ref={previewRef}
              autoPlay={isGif}
              loop={isGif}
              muted
              playsInline
              preload="metadata"
              src={src}
              onError={handleError}
              aria-label={alt}
              className={cn("max-h-80 w-full bg-[var(--media-well)]", !outbound && "media-dim")}
            />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/60 px-3 py-2 text-center text-caption font-medium text-white" aria-hidden="true">
              Ampliar vídeo
            </span>
          </span>
        )}
      </button>
      <Dialog
        open={expanded}
        onClose={close}
        title={filename || (kind === "image" ? "Imagem ampliada" : "Vídeo ampliado")}
        size="xl"
        className="wa-workspace sm:max-w-[min(1200px,96vw)]"
      >
        {expanded && (kind === "image" ? (
          <Image
            src={src}
            alt={alt}
            width={1920}
            height={1080}
            unoptimized
            onError={handleError}
            className="mx-auto h-auto max-h-[70dvh] w-auto max-w-full object-contain"
          />
        ) : (
          <video
            controls
            autoPlay
            loop={isGif}
            muted={isGif}
            playsInline
            preload="metadata"
            src={src}
            onError={handleError}
            aria-label={alt}
            className="mx-auto max-h-[70dvh] w-full rounded-md bg-black object-contain"
          />
        ))}
      </Dialog>
    </>
  );
}
