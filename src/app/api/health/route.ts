import { NextResponse, type NextRequest } from "next/server";
import { getDataMode } from "@/lib/supabase/config";
import { constantTimeTokenEquals } from "@/lib/http/webhook-signature";
import { resolveRequestId } from "@/lib/observability/logger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEPENDENCY_PROBE_TIMEOUT_MS = 2_500;

async function probeUrl(url: string, headers: Record<string, string> = {}): Promise<"ok" | "degraded"> {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(DEPENDENCY_PROBE_TIMEOUT_MS),
    });
    return response.ok ? "ok" : "degraded";
  } catch {
    return "degraded";
  }
}

/**
 * GET /api/health
 * - Público: retorna apenas liveness mínimo (`status: "ok"`, `timestamp`) + `x-request-id`,
 *   sem vazar URLs internas, tokens, versões privadas ou contagens de negócio.
 * - Operacional autenticado (`Authorization: Bearer <HEALTHCHECK_TOKEN | WHATSAPP_SERVICE_TOKEN | WHATSAPP_PAIRING_TOKEN>`):
 *   verifica prontidão real de Supabase e `whatsapp-service` (`/ready`) com timeout curto (2.5s)
 *   e responde `200` (saudável) ou `503` (degradado).
 */
export async function GET(request: NextRequest) {
  const requestId = resolveRequestId(request);
  const authHeader = request.headers.get("authorization");
  const probeSecret =
    process.env.HEALTHCHECK_TOKEN?.trim() ||
    process.env.WHATSAPP_SERVICE_TOKEN?.trim() ||
    process.env.WHATSAPP_PAIRING_TOKEN?.trim() ||
    null;

  const isAuthorizedOperator = constantTimeTokenEquals(authHeader, probeSecret);
  if (!isAuthorizedOperator) {
    return NextResponse.json(
      { status: "ok", timestamp: new Date().toISOString() },
      {
        status: 200,
        headers: {
          "cache-control": "no-store",
          "x-request-id": requestId,
        },
      },
    );
  }

  const mode = getDataMode();
  if (mode === "demo") {
    return NextResponse.json(
      {
        status: "ok",
        mode: "demo",
        checks: { supabase: "not_configured", whatsappService: "not_configured" },
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "cache-control": "no-store",
          "x-request-id": requestId,
        },
      },
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const whatsappUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");

  const [supabaseHealth, whatsappHealth] = await Promise.all([
    supabaseUrl && anonKey
      ? probeUrl(`${supabaseUrl}/auth/v1/health`, { apikey: anonKey })
      : Promise.resolve<"degraded">("degraded"),
    whatsappUrl
      ? probeUrl(`${whatsappUrl}/ready`, { "x-request-id": requestId })
      : Promise.resolve<"not_configured">("not_configured"),
  ]);

  const healthy =
    supabaseHealth === "ok" && (whatsappHealth === "ok" || whatsappHealth === "not_configured");

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      mode,
      checks: {
        supabase: supabaseHealth,
        whatsappService: whatsappHealth,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: {
        "cache-control": "no-store",
        "x-request-id": requestId,
      },
    },
  );
}
