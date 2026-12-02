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

const CACHE_TTL_MS = 30 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { url: string | null; expiresAt: number }>();
const pending = new Map<string, Promise<string | null>>();

async function loadAvatar(conversationId: string): Promise<string | null> {
  const cached = cache.get(conversationId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const inFlight = pending.get(conversationId);
  if (inFlight) return inFlight;

  const request = fetch(`/api/conversations/${encodeURIComponent(conversationId)}/avatar`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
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
      cache.set(conversationId, {
        url,
        expiresAt: Date.now() + (url ? CACHE_TTL_MS : FAILURE_TTL_MS),
      });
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
  const [profileUrl, setProfileUrl] = useState<string | null>(
    () => cache.get(conversationId)?.url ?? null,
  );

  useEffect(() => {
    let active = true;
    setProfileUrl(cache.get(conversationId)?.url ?? null);
    void loadAvatar(conversationId).then((url) => {
      if (active) setProfileUrl(url);
    });
    return () => {
      active = false;
    };
  }, [conversationId]);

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
