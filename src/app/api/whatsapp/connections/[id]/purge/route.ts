import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { callConnectionService, getServiceConfig, isConnectionId } from "@/lib/whatsapp/connection-service";
import {
  canonicalConfirmationPhone,
  describePurgeBlockers,
  parsePurgeReport,
  reportFromRpcDetails,
} from "@/lib/whatsapp/connection-purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "cache-control": "no-store" };

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function primaryBlocked(id: string): NextResponse | null {
  // Sem `WHATSAPP_CONNECTION_ID` não há como provar qual é a conexão
  // principal: falha fechada. Nenhum banco/serviço é contatado.
  const { defaultConnectionId } = getServiceConfig();
  if (!defaultConnectionId || id === defaultConnectionId) {
    return json(
      {
        error: "A conexão principal é protegida (ou não pôde ser identificada com segurança). A exclusão definitiva foi bloqueada.",
        code: "primary_connection_protected",
        complete: false,
      },
      409,
    );
  }
  return null;
}

type RpcError = { message?: string; details?: string | null; code?: string } | null;

function rpcErrorResponse(error: RpcError) {
  const message = error?.message ?? "";
  if (message.includes("admin_required") || message.includes("not_authenticated")) {
    return json({ error: "Somente administradores podem excluir conexões do WhatsApp.", code: "admin_required" }, 403);
  }
  if (message.includes("connection_not_found")) {
    return json({ error: "Conexão não encontrada nesta organização.", code: "connection_not_found" }, 404);
  }
  if (message.includes("phone_confirmation_mismatch")) {
    return json(
      { error: "O telefone digitado não corresponde ao número desta conexão. Nada foi apagado.", code: "phone_confirmation_mismatch" },
      400,
    );
  }
  if (message.includes("purge_blocked")) {
    const report = reportFromRpcDetails(error?.details);
    return json(
      {
        error: "A exclusão foi bloqueada para proteger dados que não podem ser atribuídos com segurança a esta conexão. Nada foi apagado.",
        code: "purge_blocked",
        blockers: report?.blockers ?? [],
        explanations: describePurgeBlockers(report?.blockers),
        report,
      },
      409,
    );
  }
  if (message.includes("invalid_purge_request")) {
    return json({ error: "Confirmação inválida.", code: "invalid_purge_request" }, 400);
  }
  console.error("WhatsApp connection purge RPC failed.", { code: message.slice(0, 80) });
  return json({ error: "Não foi possível validar a exclusão no banco de dados. Nada foi apagado.", code: "purge_request_failed" }, 500);
}

/**
 * Pré-visualização: número, identificação, contagens do que será apagado e
 * bloqueios de atribuição. Somente leitura.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isConnectionId(id)) return json({ error: "Identificador de conexão inválido.", code: "invalid_connection_id" }, 400);
  const blocked = primaryBlocked(id);
  if (blocked) return blocked;

  const { data, error } = await guard.supabase.rpc("get_whatsapp_connection_purge_preflight", {
    p_connection_id: id,
  });
  if (error) return rpcErrorResponse(error);
  const payload = (data ?? {}) as Record<string, unknown>;
  const report = parsePurgeReport(payload.report);
  return json({
    connectionId: id,
    phoneNumber: typeof payload.phone_number === "string" ? payload.phone_number : null,
    deletionRequestedAt: typeof payload.deletion_requested_at === "string" ? payload.deletion_requested_at : null,
    report,
    blockers: report?.blockers ?? [],
    explanations: describePurgeBlockers(report?.blockers),
  });
}

/**
 * Exclusão definitiva coordenada.
 *
 * 1. Guarda administrativa (mesma origem, sessão, papel admin) e bloqueio
 *    da conexão principal ANTES de qualquer consulta.
 * 2. Dupla confirmação: telefone completo digitado + `acknowledgeIrreversible`.
 * 3. O serviço precisa estar alcançável antes de marcar a conexão — evita
 *    deixar uma conexão bloqueada sem quem a purgue.
 * 4. `request_whatsapp_connection_purge` (RLS/tenant/admin/telefone/bloqueios)
 *    marca a conexão como em exclusão — irreversível, idempotente.
 * 5. O serviço executa e verifica todas as camadas. Sucesso só com
 *    `complete: true`; falha parcial devolve o relatório por camada.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { supabase } = guard;
  const { id } = await params;
  if (!isConnectionId(id)) return json({ error: "Identificador de conexão inválido.", code: "invalid_connection_id" }, 400);
  const blocked = primaryBlocked(id);
  if (blocked) return blocked;

  let body: { expectedPhone?: unknown; acknowledgeIrreversible?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Confirmação inválida.", code: "invalid_body" }, 400);
  }
  if (body?.acknowledgeIrreversible !== true) {
    return json(
      { error: "Confirme explicitamente que entende que a exclusão é definitiva.", code: "purge_confirmation_required" },
      400,
    );
  }
  const expectedPhone = canonicalConfirmationPhone(body?.expectedPhone);
  if (!expectedPhone) {
    return json({ error: "Digite o número completo da conexão para confirmar.", code: "invalid_phone_confirmation" }, 400);
  }

  // Serviço alcançável e responsável por esta conexão antes de qualquer marca.
  const probe = await callConnectionService(id, "status", { timeoutMs: 10_000 });
  if (!probe.ok && probe.code !== "connection_deleting") {
    if (probe.unreachable || probe.status === 503) {
      return json(
        { error: "O serviço WhatsApp está indisponível. Nada foi alterado; tente novamente mais tarde.", code: probe.code, complete: false },
        503,
      );
    }
    if (probe.code === "connection_not_managed") {
      return json({ error: probe.error, code: probe.code, complete: false }, 409);
    }
  }

  const { data: requested, error: requestError } = await supabase.rpc("request_whatsapp_connection_purge", {
    p_connection_id: id,
    p_expected_phone: expectedPhone,
  });
  let requestState: Record<string, unknown> = (requested ?? {}) as Record<string, unknown>;
  if (requestError) {
    if (!(requestError.message ?? "").includes("connection_not_found")) return rpcErrorResponse(requestError);
    // Retry depois que o banco já foi purgado: a trilha de auditoria (RLS:
    // admin da mesma organização) comprova a solicitação. O serviço ainda
    // repete a limpeza/verificação local e do Storage antes de confirmar.
    const { data: audit } = await supabase
      .from("whatsapp_connection_purges")
      .select("connection_id, purged_at")
      .eq("connection_id", id)
      .maybeSingle();
    const purgedAt = (audit as { purged_at?: string | null } | null)?.purged_at ?? null;
    if (!purgedAt) return rpcErrorResponse(requestError);
    requestState = { purged_at: purgedAt };
  }

  const result = await callConnectionService(id, "purge", {
    body: { expectedPhone, confirm: true },
    timeoutMs: 280_000,
  });
  if (!result.ok) {
    const data = result.data ?? {};
    const report = parsePurgeReport(data.report);
    const status = result.unreachable
      ? 502
      : [400, 404, 409, 500, 502, 503].includes(result.status)
        ? result.status
        : 502;
    return json(
      {
        ok: false,
        complete: false,
        state: "deleting",
        retryable: true,
        connectionId: id,
        error: result.unreachable
          ? "A conexão foi bloqueada para exclusão, mas o serviço WhatsApp não respondeu. Nada foi declarado como excluído; tente novamente."
          : result.error,
        code: result.code,
        failedLayer: typeof data.failedLayer === "string" ? data.failedLayer : null,
        layers: data.layers && typeof data.layers === "object" ? data.layers : null,
        ...(Array.isArray(data.blockers)
          ? { blockers: data.blockers, explanations: describePurgeBlockers(data.blockers) }
          : {}),
        ...(report ? { report } : {}),
        requestedAt: requestState.deletion_requested_at ?? null,
      },
      status,
    );
  }

  const data = result.data;
  if (data.complete !== true) {
    // Nunca declarar sucesso sem a confirmação explícita de todas as camadas.
    return json(
      {
        ok: false,
        complete: false,
        state: "deleting",
        retryable: true,
        connectionId: id,
        error: "O serviço não confirmou a remoção de todas as camadas. A exclusão não foi concluída.",
        code: "purge_unconfirmed",
        layers: data.layers ?? null,
      },
      502,
    );
  }
  return json({ ...data, ok: true, complete: true, connectionId: id });
}
