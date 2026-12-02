"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";

interface CustomerAvatarProps {
  conversationId: string;
  name: string;
  fallbackSrc?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "2xl";
  className?: string;
  statusDot?: "online" | "offline" | null;
}

interface AvatarCacheEntry {
  url: string | null;
  expiresAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const REQUEST_TIMEOUT_MS = 8_000;
const cache = new Map<string, AvatarCacheEntry>();
const pending = new Map<string, Promise<string | null>>();

function getCachedAvatar(conversationId: string): string | null | undefined {
  const entry = cache.get(conversationId);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(conversationId);
    return undefined;
  }

  // Atualiza a ordem de uso para que o limite funcione como LRU.
  cache.delete(conversationId);
  cache.set(conversationId, entry);
  return entry.url;
}

function setCachedAvatar(conversationId: string, url: string | null): void {
  cache.delete(conversationId);
  cache.set(conversationId, {
    url,
    expiresAt: Date.now() + (url ? CACHE_TTL_MS : FAILURE_TTL_MS),
  });

  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function loadAvatar(conversationId: string): Promise<string | null> {
  const cached = getCachedAvatar(conversationId);
  if (cached !== undefined) return cached;

  const inFlight = pending.get(conversationId);
  if (inFlight) return inFlight;

  const request = fetch(`/api/conversations/${encodeURIComponent(conversationId)}/avatar`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) return null;
      const payload = (await response.json()) as { url?: unknown };
      return typeof payload.url === "string" && payload.url.startsWith("https://")
        ? payload.url
        : null;
    })
    .catch(() => null)
    .then((url) => {
      setCachedAvatar(conversationId, url);
      return url;
    })
    .finally(() => pending.delete(conversationId));

  pending.set(conversationId, request);
  return request;
}

export function CustomerAvatar({
  conversationId,
  name,
  fallbackSrc,
  size = "md",
  className,
  statusDot,
}: CustomerAvatarProps) {
  const [loaded, setLoaded] = useState<{
    conversationId: string;
    url: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const cached = getCachedAvatar(conversationId);
    setLoaded({ conversationId, url: cached ?? null });

    void loadAvatar(conversationId).then((url) => {
      if (active) setLoaded({ conversationId, url });
    });

    return () => {
      active = false;
    };
  }, [conversationId]);

  // Nunca exibe por um frame a foto da conversa anterior ao trocar de contato.
  const profileUrl =
    loaded?.conversationId === conversationId ? loaded.url : null;

  return (
    <Avatar
      name={name}
      src={profileUrl ?? fallbackSrc}
      size={size}
      className={className}
      statusDot={statusDot}
    />
  );
}
