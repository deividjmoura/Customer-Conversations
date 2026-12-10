import { describe, expect, it } from "vitest";
import {
  DEGRADED_FALLBACK_POLL_MS,
  HEALTHY_SAFETY_SWEEP_MS,
  createRealtimeResilienceTracker,
} from "./realtime-resilience";

describe("createRealtimeResilienceTracker", () => {
  it("não dispara reidratação no primeiro SUBSCRIBED saudável e usa intervalo lento de segurança", () => {
    const tracker = createRealtimeResilienceTracker();
    const r1 = tracker.onChannelStatus("conversations", "SUBSCRIBED", 1_000);
    const r2 = tracker.onChannelStatus("connections", "SUBSCRIBED", 1_010);

    expect(r1.shouldRehydrate).toBe(false);
    expect(r2.shouldRehydrate).toBe(false);
    expect(tracker.getHealth()).toBe("subscribed");
    expect(HEALTHY_SAFETY_SWEEP_MS).toBe(30_000);
    expect(tracker.fallbackPollIntervalMs()).toBe(HEALTHY_SAFETY_SWEEP_MS);
  });

  it("entra em modo degradado em TIMED_OUT/CHANNEL_ERROR e reidrata automaticamente ao recuperar SUBSCRIBED", () => {
    const tracker = createRealtimeResilienceTracker();
    tracker.onChannelStatus("conversations", "SUBSCRIBED", 1_000);
    tracker.onChannelStatus("connections", "SUBSCRIBED", 1_010);

    const drop = tracker.onChannelStatus("conversations", "TIMED_OUT", 5_000);
    expect(drop.health).toBe("degraded");
    expect(tracker.fallbackPollIntervalMs()).toBe(DEGRADED_FALLBACK_POLL_MS);

    const recovered = tracker.onChannelStatus("conversations", "SUBSCRIBED", 9_000);
    expect(recovered.health).toBe("subscribed");
    expect(recovered.shouldRehydrate).toBe(true);
    expect(recovered.reason).toBe("channel_recovered");
  });

  it("reidrata ao retornar de aba oculta por longo período ou após evento online com proteção contra tempestade", () => {
    const tracker = createRealtimeResilienceTracker({
      hiddenGapThresholdMs: 15_000,
      minRehydrateIntervalMs: 3_000,
    });
    tracker.onChannelStatus("conversations", "SUBSCRIBED", 1_000);
    tracker.onChannelStatus("connections", "SUBSCRIBED", 1_000);

    tracker.onVisibilityChange("hidden", 10_000);
    // Retorno rápido (<15s) sem degradação: não reidrata
    expect(tracker.onVisibilityChange("visible", 15_000).shouldRehydrate).toBe(false);

    tracker.onVisibilityChange("hidden", 20_000);
    // Retorno após hibernação (>=15s): reidrata!
    const resumed = tracker.onVisibilityChange("visible", 40_000);
    expect(resumed.shouldRehydrate).toBe(true);
    expect(resumed.reason).toBe("tab_resumed");

    // Evento online 500ms depois: bloqueado pelo cooldown anti-tempestade de 3s
    expect(tracker.onNetworkOnline(40_500).shouldRehydrate).toBe(false);
    // Após cooldown: permitido
    const online = tracker.onNetworkOnline(44_000);
    expect(online.shouldRehydrate).toBe(true);
    expect(online.reason).toBe("network_online");
  });
});
