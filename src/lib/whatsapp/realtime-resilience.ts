export type RealtimeChannelKey = "conversations" | "connections";
export type RealtimeHealthState = "connecting" | "subscribed" | "degraded";

export const DEGRADED_FALLBACK_POLL_MS = 20_000;
// Catch silent Realtime gaps quickly even when Supabase still reports SUBSCRIBED.
// This is a lightweight safety net; realtime remains the primary delivery path.
export const HEALTHY_SAFETY_SWEEP_MS = 30_000;
export const HIDDEN_GAP_THRESHOLD_MS = 15_000;
export const MIN_REHYDRATE_INTERVAL_MS = 3_000;

export interface RehydrateDecision {
  shouldRehydrate: boolean;
  reason: "channel_recovered" | "network_online" | "tab_resumed" | null;
  health: RealtimeHealthState;
}

export function createRealtimeResilienceTracker(options: {
  hiddenGapThresholdMs?: number;
  minRehydrateIntervalMs?: number;
} = {}) {
  const hiddenGapThresholdMs = options.hiddenGapThresholdMs ?? HIDDEN_GAP_THRESHOLD_MS;
  const minRehydrateIntervalMs = options.minRehydrateIntervalMs ?? MIN_REHYDRATE_INTERVAL_MS;

  const channelStates: Record<RealtimeChannelKey, RealtimeHealthState> = {
    conversations: "connecting",
    connections: "connecting",
  };
  let hadGap = false;
  let hiddenAtMs: number | null = null;
  let lastRehydrateAtMs = Number.NEGATIVE_INFINITY;

  function computeHealth(): RealtimeHealthState {
    if (channelStates.conversations === "degraded" || channelStates.connections === "degraded") {
      return "degraded";
    }
    if (channelStates.conversations === "subscribed" && channelStates.connections === "subscribed") {
      return "subscribed";
    }
    return "connecting";
  }

  function tryGrantRehydrate(
    reason: NonNullable<RehydrateDecision["reason"]>,
    nowMs: number,
  ): RehydrateDecision {
    const health = computeHealth();
    if (nowMs - lastRehydrateAtMs < minRehydrateIntervalMs) {
      return { shouldRehydrate: false, reason: null, health };
    }
    lastRehydrateAtMs = nowMs;
    return { shouldRehydrate: true, reason, health };
  }

  return {
    getHealth: computeHealth,

    fallbackPollIntervalMs(): number {
      return computeHealth() === "degraded" ? DEGRADED_FALLBACK_POLL_MS : HEALTHY_SAFETY_SWEEP_MS;
    },

    onChannelStatus(channel: RealtimeChannelKey, status: string, nowMs = Date.now()): RehydrateDecision {
      const normalized = String(status || "").toUpperCase();
      if (normalized === "SUBSCRIBED") {
        const wasDegraded = channelStates[channel] === "degraded" || hadGap;
        channelStates[channel] = "subscribed";
        const health = computeHealth();
        if (wasDegraded && health === "subscribed") {
          hadGap = false;
          return tryGrantRehydrate("channel_recovered", nowMs);
        }
        return { shouldRehydrate: false, reason: null, health };
      }

      if (normalized === "TIMED_OUT" || normalized === "CHANNEL_ERROR" || normalized === "CLOSED") {
        channelStates[channel] = "degraded";
        hadGap = true;
        return { shouldRehydrate: false, reason: null, health: computeHealth() };
      }

      return { shouldRehydrate: false, reason: null, health: computeHealth() };
    },

    onVisibilityChange(visibilityState: string, nowMs = Date.now()): RehydrateDecision {
      if (visibilityState === "hidden") {
        if (hiddenAtMs === null) hiddenAtMs = nowMs;
        return { shouldRehydrate: false, reason: null, health: computeHealth() };
      }
      const sleptMs = hiddenAtMs !== null ? nowMs - hiddenAtMs : 0;
      hiddenAtMs = null;
      if (sleptMs >= hiddenGapThresholdMs || computeHealth() === "degraded") {
        return tryGrantRehydrate("tab_resumed", nowMs);
      }
      return { shouldRehydrate: false, reason: null, health: computeHealth() };
    },

    onNetworkOnline(nowMs = Date.now()): RehydrateDecision {
      hadGap = false;
      return tryGrantRehydrate("network_online", nowMs);
    },
  };
}
