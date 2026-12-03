"use client";

import { useState } from "react";
import { cn, getInitials } from "@/lib/utils";

type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl" | "2xl";

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  className?: string;
}

const SIZES: Record<AvatarSize, { box: string; text: string }> = {
  xs: { box: "h-6 w-6", text: "text-[10px]" },
  sm: { box: "h-9 w-9", text: "text-caption" },
  md: { box: "h-10 w-10", text: "text-aux" },
  lg: { box: "h-12 w-12", text: "text-body" },
  xl: { box: "h-16 w-16", text: "text-lg" },
  "2xl": { box: "h-[72px] w-[72px]", text: "text-xl" },
};

const AVATAR_TINT_CLASSES = [
  "bg-[var(--avatar-0-bg)] text-[var(--avatar-0-fg)]",
  "bg-[var(--avatar-1-bg)] text-[var(--avatar-1-fg)]",
  "bg-[var(--avatar-2-bg)] text-[var(--avatar-2-fg)]",
  "bg-[var(--avatar-3-bg)] text-[var(--avatar-3-fg)]",
  "bg-[var(--avatar-4-bg)] text-[var(--avatar-4-fg)]",
] as const;

function avatarTintIndex(seed: string | null | undefined): number {
  const value = seed?.trim() || "?";
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash % AVATAR_TINT_CLASSES.length;
}

const LEADING_EMOJI = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/u;

function extractDisplayGlyph(name: string | null | undefined): { text: string; isEmoji: boolean } {
  const trimmed = name?.trim() ?? "";
  const emojiMatch = trimmed.match(LEADING_EMOJI);
  if (emojiMatch?.[1]) {
    return { text: emojiMatch[1], isEmoji: true };
  }
  return { text: getInitials(trimmed), isEmoji: false };
}

/**
 * Avatar circular determinístico (24, 32, 40, 48, 64px) sobre os 5 tints
 * da paleta Lagom Fjord, preservando fotos e emojis iniciais.
 */
export function Avatar({ name, src, size = "md", className }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const scale = SIZES[size];
  const tintClass = AVATAR_TINT_CLASSES[avatarTintIndex(name)];
  const glyph = extractDisplayGlyph(name);
  const trimmedSrc = src?.trim() || null;
  const showImage = Boolean(trimmedSrc && failedSrc !== trimmedSrc);

  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      {showImage && trimmedSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={trimmedSrc}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(trimmedSrc)}
          className={cn(
            "media-dim rounded-full object-cover ring-1 ring-line",
            scale.box,
          )}
        />
      ) : (
        <span
          className={cn(
            "flex select-none items-center justify-center rounded-full font-semibold tracking-tight",
            tintClass,
            scale.box,
            glyph.isEmoji ? "text-base" : scale.text,
          )}
          aria-hidden="true"
        >
          {glyph.text}
        </span>
      )}
    </span>
  );
}
