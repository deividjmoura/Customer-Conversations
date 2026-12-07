import React from "react";
import { renderToString } from "react-dom/server";
import { NextRequest } from "next/server";
import type { ConversationSummary, ConversationTag } from "@/lib/types";
import { EMPTY_INBOX_PRESENTATION } from "@/lib/inbox-presentation";

type TenantDataset = {
  orgId: string;
  userId: string;
  email: string;
  connectionId: string;
  sellers: Array<{ id: string; organization_id: string; name: string; avatar_url: string | null }>;
  connections: Array<{
    id: string;
    organization_id: string;
    seller_id: string;
    phone_number: string;
    display_name: string | null;
    account_type: "business" | "personal";
    connection_status: "connected";
    auto_connect: boolean;
    disconnected_at: null;
    deletion_requested_at: null;
    created_at: string;
    sellers: { name: string };
  }>;
  tags: ConversationTag[];
  quickReplies: Array<{
    id: string;
    organization_id: string;
    shortcut: string;
    content: string;
    created_by: string;
    created_at: string;
    updated_at: string;
  }>;
  conversations: Array<Record<string, unknown>>;
  tagLinks: Array<{ conversation_id: string; tag_id: string; organization_id: string }>;
};

function uuidFromIndex(prefix: string, index: number): string {
  const hex = index.toString(16).padStart(12, "0");
  return `${prefix}-4000-8000-${hex}`;
}

function buildDataset(seedPrefix: string, orgId: string, userId: string, count: number): TenantDataset {
  const sellerId = uuidFromIndex(`${seedPrefix}01`, 1);
  const connectionId = uuidFromIndex(`${seedPrefix}02`, 1);
  const tags: ConversationTag[] = Array.from({ length: 24 }, (_, idx) => ({
    id: uuidFromIndex(`${seedPrefix}03`, idx + 1),
    organization_id: orgId,
    name: `Etiqueta ${idx + 1}`,
    color: (["slate", "brand", "emerald", "amber", "rose", "violet"] as const)[idx % 6],
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
  }));

  const quickReplies = Array.from({ length: 20 }, (_, idx) => ({
    id: uuidFromIndex(`${seedPrefix}04`, idx + 1),
    organization_id: orgId,
    shortcut: `atalho_${idx + 1}`,
    content: `Resposta padronizada número ${idx + 1} para atendimento rápido.`,
    created_by: userId,
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
  }));

  const tagLinks: Array<{ conversation_id: string; tag_id: string; organization_id: string }> = [];
  const conversations = Array.from({ length: count }, (_, idx) => {
    const convId = uuidFromIndex(`${seedPrefix}05`, idx + 1);
    const ts = new Date(Date.UTC(2026, 11, 4, 18, 0, 0) - idx * 60_000).toISOString();
    const t1 = tags[idx % tags.length].id;
    const t2 = tags[(idx + 3) % tags.length].id;
    tagLinks.push(
      { conversation_id: convId, tag_id: t1, organization_id: orgId },
      { conversation_id: convId, tag_id: t2, organization_id: orgId },
    );
    return {
      id: convId,
      organization_id: orgId,
      status: idx % 5 === 0 ? "pending" : "open",
      unread_count: idx % 4 === 0 ? (idx % 5) + 1 : 0,
      last_message_at: ts,
      created_at: ts,
      updated_at: ts,
      chat_type: idx % 10 === 0 ? "group" : "direct",
      chat_jid:
        idx % 10 === 0
          ? `120363000000${String(idx).padStart(6, "0")}@g.us`
          : `5547991${String(idx).padStart(5, "0")}@s.whatsapp.net`,
      chat_name: idx % 10 === 0 ? `Grupo Operacional ${idx}` : null,
      whatsapp_connection_id: connectionId,
      archived_at: null,
      customers:
        idx % 10 === 0
          ? null
          : {
              name: `Cliente Demonstração ${idx + 1}`,
              phone_number: `+5547991${String(idx).padStart(5, "0")}`,
              avatar_url: null,
            },
      sellers: { id: sellerId, name: "Atendente Principal", avatar_url: null },
      whatsapp_connections: {
        phone_number: "+5547999000001",
        account_type: "business",
        connection_status: "connected",
      },
      messages: [
        {
          id: uuidFromIndex(`${seedPrefix}06`, idx + 1),
          content: `Mensagem recente da conversa ${idx + 1} com detalhes do pedido e acompanhamento.`,
          message_type: "text",
          direction: idx % 2 === 0 ? "inbound" : "outbound",
          status: idx % 2 === 0 ? null : "sent",
          sent_at: ts,
        },
      ],
      conversation_tag_links: [{ tag_id: t1 }, { tag_id: t2 }],
    };
  });

  return {
    orgId,
    userId,
    email: `admin-${orgId}@bench.local`,
    connectionId,
    sellers: [{ id: sellerId, organization_id: orgId, name: "Atendente Principal", avatar_url: null }],
    connections: [
      {
        id: connectionId,
        organization_id: orgId,
        seller_id: sellerId,
        phone_number: "+5547999000001",
        display_name: "Atendimento Principal",
        account_type: "business",
        connection_status: "connected",
        auto_connect: true,
        disconnected_at: null,
        deletion_requested_at: null,
        created_at: "2026-12-01T09:00:00.000Z",
        sellers: { name: "Atendente Principal" },
      },
    ],
    tags,
    quickReplies,
    conversations,
    tagLinks,
  };
}

const TENANT_A = buildDataset("aaaa00", "11111111-1111-4111-8111-111111111111", "aaaaaaaa-1111-4111-8111-111111111111", 450);
const TENANT_B = buildDataset("bbbb00", "22222222-2222-4222-8222-222222222222", "bbbbbbbb-2222-4222-8222-222222222222", 120);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type CallStats = {
  supabaseRoundTrips: number;
  authRoundTrips: number;
  baileysRoundTrips: number;
  maxQueryUriChars: number;
  rowsTransferred: number;
};

let activeTenantContext: { tenant: TenantDataset; stats: CallStats; supabaseRttMs: number } | null = null;

function deterministicJitter(step: number): number {
  const offsets = [-6, -2, 0, 3, 7, -4, 2, 5];
  return offsets[step % offsets.length];
}

function createSimulatedSupabaseClient(tenant: TenantDataset, stats: CallStats, supabaseRttMs: number) {
  const netDelay = async (rowCount = 1, uriChars = 64) => {
    stats.supabaseRoundTrips += 1;
    if (uriChars > stats.maxQueryUriChars) stats.maxQueryUriChars = uriChars;
    stats.rowsTransferred += rowCount;
    const rtt = Math.max(1, supabaseRttMs + deterministicJitter(stats.supabaseRoundTrips) + Math.min(45, Math.ceil(rowCount * 0.06)));
    await sleep(rtt);
  };

  return {
    auth: {
      async getUser() {
        stats.authRoundTrips += 1;
        await netDelay(1, 48);
        return { data: { user: { id: tenant.userId, email: tenant.email } }, error: null };
      },
    },
    rpc: async () => {
      await netDelay(1, 64);
      return { data: {}, error: null };
    },
    from(table: string) {
      let selectCols = "*";
      let rowLimit: number | null = null;
      let inFilterValues: string[] | null = null;
      const filters: Record<string, unknown> = {};

      const execute = async () => {
        const uriEstimate =
          40 +
          table.length +
          selectCols.length +
          (inFilterValues ? inFilterValues.join(",").length + 24 : 0);

        if (table === "profiles") {
          await netDelay(1, uriEstimate);
          return { data: { role: "admin", organization_id: tenant.orgId }, error: null };
        }
        if (table === "whatsapp_connections") {
          await netDelay(tenant.connections.length, uriEstimate);
          return { data: tenant.connections, error: null };
        }
        if (table === "sellers") {
          await netDelay(tenant.sellers.length, uriEstimate);
          return { data: tenant.sellers, error: null };
        }
        if (table === "conversation_tags") {
          await netDelay(tenant.tags.length, uriEstimate);
          return { data: tenant.tags, error: null };
        }
        if (table === "quick_replies") {
          await netDelay(tenant.quickReplies.length, uriEstimate);
          return { data: tenant.quickReplies, error: null };
        }
        if (table === "conversation_tag_links") {
          const set = new Set(inFilterValues ?? []);
          const rows = tenant.tagLinks.filter((item) => set.has(item.conversation_id));
          await netDelay(rows.length, uriEstimate);
          return { data: rows, error: null };
        }
        if (table === "conversations") {
          const includeLinks = selectCols.includes("conversation_tag_links");
          let rows = tenant.conversations;
          if (typeof filters.whatsapp_connection_id === "string") {
            rows = rows.filter((r) => r.whatsapp_connection_id === filters.whatsapp_connection_id);
          }
          if (rowLimit !== null) {
            rows = rows.slice(0, rowLimit);
          }
          const projected = rows.map((row) => {
            if (includeLinks) return row;
            const copy = { ...row };
            delete copy.conversation_tag_links;
            return copy;
          });
          await netDelay(projected.length, uriEstimate);
          return { data: projected, error: null };
        }
        await netDelay(0, uriEstimate);
        return { data: [], error: null };
      };

      const builder = {
        select(cols: string) {
          selectCols = cols;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters[col] = val;
          return builder;
        },
        in(col: string, vals: string[]) {
          if (col === "conversation_id") inFilterValues = vals;
          return builder;
        },
        is() {
          return builder;
        },
        not() {
          return builder;
        },
        order() {
          return builder;
        },
        limit(count: number, opts?: { referencedTable?: string }) {
          if (!opts?.referencedTable) {
            rowLimit = count;
          }
          return builder;
        },
        single() {
          return execute();
        },
        maybeSingle() {
          return execute();
        },
        then<TResult1 = unknown, TResult2 = never>(
          onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null,
          onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
        ) {
          return execute().then(onfulfilled, onrejected);
        },
      };
      return builder;
    },
  };
}

export function getActiveSimulatedClient() {
  if (!activeTenantContext) return null;
  return createSimulatedSupabaseClient(
    activeTenantContext.tenant,
    activeTenantContext.stats,
    activeTenantContext.supabaseRttMs,
  );
}

export function percentiles(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (p: number) => {
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[index].toFixed(2));
  };
  const mean = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
  return {
    n: sorted.length,
    min: Number(sorted[0].toFixed(2)),
    p50: pick(50),
    p95: pick(95),
    p99: pick(99),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number(mean.toFixed(2)),
  };
}

export async function runBenchmarks() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://bench-project.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-bench-key";
  process.env.NEXT_PUBLIC_SITE_URL = "https://app.bench.local";
  process.env.WHATSAPP_SERVICE_URL = "http://whatsapp-baileys.railway.internal:3001";
  process.env.WHATSAPP_SERVICE_TOKEN = "bench-service-token";

  const { middleware } = await import("@/middleware");
  const { getDashboardData } = await import("@/lib/data/conversations");
  const { SidebarConversations } = await import("@/components/dashboard/SidebarConversations");

  let baileysDelayMs = 60;
  let baileysShouldTimeout = false;
  let currentStats: CallStats | null = null;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/connections")) {
      if (currentStats) currentStats.baileysRoundTrips += 1;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (baileysShouldTimeout) {
            const err = new DOMException("The operation was aborted due to timeout", "TimeoutError");
            reject(err);
          } else {
            resolve();
          }
        }, baileysDelayMs);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
        });
      });
      return new Response(
        JSON.stringify({
          connections: [
            {
              connectionId: TENANT_A.connectionId,
              connected: true,
              registered: true,
              pairingPending: false,
              lastCloseCode: null,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  async function measureScenario(opts: {
    iterations: number;
    supabaseRttMs: number;
    serviceDelayMs: number;
    serviceTimeout?: boolean;
  }) {
    baileysDelayMs = opts.serviceDelayMs;
    baileysShouldTimeout = Boolean(opts.serviceTimeout);
    const durations: number[] = [];
    let lastStats: CallStats = {
      supabaseRoundTrips: 0,
      authRoundTrips: 0,
      baileysRoundTrips: 0,
      maxQueryUriChars: 0,
      rowsTransferred: 0,
    };
    let returnedConversations = 0;

    // Warmup
    {
      const stats: CallStats = {
        supabaseRoundTrips: 0,
        authRoundTrips: 0,
        baileysRoundTrips: 0,
        maxQueryUriChars: 0,
        rowsTransferred: 0,
      };
      currentStats = stats;
      activeTenantContext = { tenant: TENANT_A, stats, supabaseRttMs: opts.supabaseRttMs };
      const warmupData = await getDashboardData();
      returnedConversations = warmupData?.conversations.length ?? 0;
    }

    for (let i = 0; i < opts.iterations; i += 1) {
      const stats: CallStats = {
        supabaseRoundTrips: 0,
        authRoundTrips: 0,
        baileysRoundTrips: 0,
        maxQueryUriChars: 0,
        rowsTransferred: 0,
      };
      currentStats = stats;
      activeTenantContext = { tenant: TENANT_A, stats, supabaseRttMs: opts.supabaseRttMs };
      const start = performance.now();
      const result = await getDashboardData();
      const elapsed = performance.now() - start;
      if (!result || result.organizationId !== TENANT_A.orgId) {
        throw new Error("Unexpected dashboard result or organization mismatch");
      }
      if (result.conversations.some((c) => c.organization_id !== TENANT_A.orgId)) {
        throw new Error("CRITICAL: Cross-tenant data leak detected in benchmark!");
      }
      durations.push(elapsed);
      lastStats = stats;
      returnedConversations = result.conversations.length;
    }

    return {
      latencyMs: percentiles(durations),
      roundTripsPerRequest: {
        supabaseTotal: lastStats.supabaseRoundTrips,
        authCalls: lastStats.authRoundTrips,
        baileysCalls: lastStats.baileysRoundTrips,
      },
      maxQueryUriChars: lastStats.maxQueryUriChars,
      rowsTransferred: lastStats.rowsTransferred,
      returnedConversations,
    };
  }

  // Scenario 1: Healthy cross-region (iad <-> sa-east-1 ~120ms, Baileys ~60ms)
  const healthy = await measureScenario({
    iterations: 15,
    supabaseRttMs: 120,
    serviceDelayMs: 60,
  });

  // Scenario 2: Degraded/stalled Baileys service (2500ms stall)
  const baileysStalled = await measureScenario({
    iterations: 8,
    supabaseRttMs: 120,
    serviceDelayMs: 2500,
  });

  // Scenario 3: Middleware overhead on API & Public Legal routes (simulated 120ms Auth RTT)
  const mwApiSamples: number[] = [];
  let mwApiAuthCalls = 0;
  for (let i = 0; i < 15; i += 1) {
    const stats: CallStats = {
      supabaseRoundTrips: 0,
      authRoundTrips: 0,
      baileysRoundTrips: 0,
      maxQueryUriChars: 0,
      rowsTransferred: 0,
    };
    activeTenantContext = { tenant: TENANT_A, stats, supabaseRttMs: 120 };
    const t0 = performance.now();
    await middleware(new NextRequest("https://app.bench.local/api/conversations/11111111-1111-4111-8111-111111111111/messages"));
    await middleware(new NextRequest("https://app.bench.local/privacidade"));
    mwApiSamples.push(performance.now() - t0);
    mwApiAuthCalls = stats.authRoundTrips;
  }

  // Scenario 4: Real CPU SSR renderToString of SidebarConversations with 450 conversations
  const fullData = (() => {
    const summaries: ConversationSummary[] = TENANT_A.conversations.map((item: Record<string, unknown>) => ({
      id: String(item.id),
      organization_id: TENANT_A.orgId,
      whatsapp_connection_id: TENANT_A.connectionId,
      status: "open",
      unread_count: Number(item.unread_count ?? 0),
      last_message_at: String(item.last_message_at),
      created_at: String(item.created_at),
      updated_at: String(item.updated_at),
      customer_name:
        (item.customers as { name?: string } | null)?.name ??
        String(item.chat_name ?? "Contato"),
      customer_phone:
        (item.customers as { phone_number?: string } | null)?.phone_number ?? "",
      customer_avatar: null,
      chat_type: (item.chat_type as "direct" | "group") ?? "direct",
      chat_jid: String(item.chat_jid),
      chat_name: (item.chat_name as string | null) ?? null,
      seller_id: TENANT_A.sellers[0].id,
      seller_name: TENANT_A.sellers[0].name,
      seller_avatar: null,
      connection_phone: "+5547999000001",
      connection_type: "business",
      connection_status: "connected",
      archived_at: null,
      last_message_content: "Mensagem recente da conversa com detalhes do pedido.",
      last_message_type: "text",
      last_message_direction: "inbound",
      last_message_status: null,
      tag_ids: [TENANT_A.tags[0].id, TENANT_A.tags[1].id],
    }));
    return summaries;
  })();

  // Warmup CPU render
  for (let w = 0; w < 5; w += 1) {
    renderToString(
      React.createElement(SidebarConversations, {
        conversations: fullData,
        tags: TENANT_A.tags,
        selectedId: null,
        search: "",
        onSearchChange: () => undefined,
        onSelect: () => undefined,
        onOpenInfo: () => undefined,
        onArchive: () => undefined,
        onMarkUnread: () => undefined,
        onMarkReadMany: () => Promise.resolve({ succeeded: [], failed: [] }),
        presentation: EMPTY_INBOX_PRESENTATION,
        onTogglePreference: () => undefined,
        onOpenBoard: () => undefined,
        archived: false,
        onOpenArchived: () => undefined,
        hiddenOnMobile: false,
      }),
    );
  }

  const renderSamples: number[] = [];
  let renderedHtmlBytes = 0;
  for (let i = 0; i < 60; i += 1) {
    const t0 = performance.now();
    const html = renderToString(
      React.createElement(SidebarConversations, {
        conversations: fullData,
        tags: TENANT_A.tags,
        selectedId: null,
        search: "",
        onSearchChange: () => undefined,
        onSelect: () => undefined,
        onOpenInfo: () => undefined,
        onArchive: () => undefined,
        onMarkUnread: () => undefined,
        onMarkReadMany: () => Promise.resolve({ succeeded: [], failed: [] }),
        presentation: EMPTY_INBOX_PRESENTATION,
        onTogglePreference: () => undefined,
        onOpenBoard: () => undefined,
        archived: false,
        onOpenArchived: () => undefined,
        hiddenOnMobile: false,
      }),
    );
    renderSamples.push(performance.now() - t0);
    renderedHtmlBytes = Buffer.byteLength(html, "utf8");
  }

  // Scenario 5: Cross-tenant isolation check under sequential tenant switch
  {
    const statsB: CallStats = {
      supabaseRoundTrips: 0,
      authRoundTrips: 0,
      baileysRoundTrips: 0,
      maxQueryUriChars: 0,
      rowsTransferred: 0,
    };
    baileysDelayMs = 10;
    baileysShouldTimeout = false;
    activeTenantContext = { tenant: TENANT_B, stats: statsB, supabaseRttMs: 5 };
    const resultB = await getDashboardData();
    if (
      !resultB ||
      resultB.organizationId !== TENANT_B.orgId ||
      resultB.conversations.some((c) => c.organization_id !== TENANT_B.orgId)
    ) {
      throw new Error("CRITICAL: Tenant B isolation check failed after Tenant A benchmark!");
    }
  }

  globalThis.fetch = originalFetch;

  return {
    timestamp: new Date().toISOString(),
    methodology: {
      realComponents: [
        "src/middleware.ts",
        "src/lib/data/conversations.ts (getDashboardData)",
        "src/lib/data/connections.ts (getConnectionOverview)",
        "src/lib/whatsapp/connection-service.ts (fetchServiceConnections)",
        "src/components/dashboard/SidebarConversations.tsx (React 19 renderToString)",
      ],
      simulatedComponents: [
        "Cross-region HTTPS RTT iad <-> sa-east-1 (120ms base + deterministic jitter + payload factor)",
        "whatsapp-baileys /connections HTTP RTT (60ms healthy vs 2500ms degraded)",
      ],
      dataset: {
        tenantAConversations: 450,
        tenantATags: 24,
        tenantATagLinks: 900,
        tenantAQuickReplies: 20,
        tenantBConversations: 120,
      },
    },
    scenarios: {
      getDashboardData_healthy: healthy,
      getDashboardData_baileysDegraded2500ms: baileysStalled,
      middleware_apiPlusPublicPair: {
        latencyMs: percentiles(mwApiSamples),
        authCallsPerPair: mwApiAuthCalls,
      },
      sidebarConversations_cpuRender450: {
        latencyMs: percentiles(renderSamples),
        renderedHtmlBytes,
      },
    },
  };
}
