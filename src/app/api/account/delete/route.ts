import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSameOriginRequest } from "@/lib/http/request-guards";
import { getServiceConfig } from "@/lib/whatsapp/connection-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const NO_STORE = { "cache-control": "no-store" };
const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

async function deleteAuthUserIfPresent(admin: NonNullable<ReturnType<typeof createAdminClient>>, userId: string) {
  const lookup = await admin.auth.admin.getUserById(userId);
  if (lookup.error) {
    const code = String((lookup.error as { code?: string }).code ?? "");
    const message = lookup.error.message.toLowerCase();
    if (lookup.error.status === 404 || code === "user_not_found" || message.includes("user not found")) return null;
    return lookup.error;
  }
  if (!lookup.data.user) return null;
  const removed = await admin.auth.admin.deleteUser(userId);
  return removed.error;
}

type DeletionJob = {
  id: string;
  organization_id: string;
  requested_by: string;
  organization_name: string;
  organization_slug: string;
  owner_user_id: string;
  member_user_ids: string[];
  remaining_user_ids: string[];
  state: "connections_pending" | "organization_pending" | "auth_cleanup_pending" | "owner_cleanup_pending" | "complete";
};

export async function GET(request: NextRequest) {
  if (!isSameOriginRequest(request)) return json({ error: "Origem da solicitação não autorizada." }, 403);
  const supabase = await createClient();
  if (!supabase) return json({ error: "Supabase não configurado.", code: "supabase_unavailable" }, 503);
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return json({ error: "Faça login para continuar.", code: "not_authenticated" }, 401);
  const { data: profile } = await supabase.from("profiles").select("organization_id, role").eq("id", user.id).maybeSingle();

  if (profile?.role === "admin" && profile.organization_id) {
    const { data, error } = await supabase.rpc("get_organization_deletion_preflight", {
      p_organization_id: profile.organization_id,
    });
    if (error) {
      if (error.message?.includes("organization_owner_required")) {
        return json({ error: "Somente o proprietário da organização pode solicitar a exclusão integral.", code: "organization_owner_required" }, 403);
      }
      console.error("Organization deletion preflight failed.", { code: error.code ?? "preflight_failed" });
      return json({ error: "Não foi possível preparar a prévia da exclusão.", code: "preflight_failed" }, 500);
    }
    return json((data ?? {}) as Record<string, unknown>);
  }

  // Após remover a organização, o job permanece sem FK para que o dono ainda
  // consiga retomar a limpeza das contas Auth que ficaram pendentes.
  const admin = createAdminClient();
  if (!admin) return json({ error: "A recuperação da exclusão não está configurada.", code: "admin_unavailable" }, 503);
  const { data: job } = await admin.from("organization_deletion_jobs")
    .select("organization_name, organization_slug, member_user_ids, state, created_at")
    .eq("requested_by", user.id)
    .in("state", ["organization_pending", "auth_cleanup_pending", "owner_cleanup_pending"])
    .maybeSingle();
  if (!job) return json({ error: "Organização não encontrada.", code: "organization_not_found" }, 404);
  return json({
    organizationName: job.organization_name,
    organizationSlug: job.organization_slug,
    members: Array.isArray(job.member_user_ids) ? job.member_user_ids.length : 0,
    connections: 0,
    conversations: 0,
    messages: 0,
    storageObjects: 0,
    blockers: [],
    deletionRequestedAt: job.created_at,
  });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return json({ error: "Origem da solicitação não autorizada." }, 403);

  let body: { expectedSlug?: unknown; acknowledgeIrreversible?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Confirmação inválida.", code: "invalid_body" }, 400);
  }
  if (body?.acknowledgeIrreversible !== true || typeof body.expectedSlug !== "string" || !body.expectedSlug.trim()) {
    return json({ error: "Digite o identificador da organização e marque a confirmação para continuar.", code: "organization_confirmation_required" }, 400);
  }

  const supabase = await createClient();
  if (!supabase) return json({ error: "Supabase não configurado.", code: "supabase_unavailable" }, 503);
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return json({ error: "Faça login para continuar.", code: "not_authenticated" }, 401);

  const admin = createAdminClient();
  if (!admin) return json({ error: "A exclusão integral não está configurada neste servidor.", code: "admin_unavailable" }, 503);

  const { data: profile } = await supabase
    .from("profiles")
    .select("organization_id, role")
    .eq("id", user.id)
    .maybeSingle();

  let job: DeletionJob | null = null;
  let requestPayload: Record<string, unknown> | null = null;

  if (profile?.role === "admin" && profile.organization_id) {
    const { data: existingJob, error: existingJobError } = await admin
      .from("organization_deletion_jobs")
      .select("state")
      .eq("organization_id", profile.organization_id)
      .neq("state", "complete")
      .maybeSingle();
    if (existingJobError) return json({ error: "Não foi possível verificar o estado da exclusão.", code: "deletion_job_unavailable" }, 503);

    if (!existingJob || existingJob.state === "connections_pending") {
      const service = getServiceConfig();
      if (!service.url || !service.token) {
        return json({ error: "O serviço WhatsApp precisa estar atualizado e disponível antes de iniciar a exclusão. Nenhum dado foi removido.", code: "service_not_ready" }, 503);
      }
      try {
        const readiness = await fetch(`${service.url}/organizations/${profile.organization_id}/purge`, {
          method: "GET",
          headers: { authorization: `Bearer ${service.token}` },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        const readinessBody = await readiness.json().catch(() => ({})) as Record<string, unknown>;
        if (!readiness.ok || readinessBody.organizationPurge !== true || readinessBody.available !== true) {
          return json({ error: "O serviço WhatsApp ainda não oferece suporte à exclusão integral. Nenhum dado foi removido; aguarde a atualização do serviço.", code: "service_not_ready" }, 503);
        }
      } catch {
        return json({ error: "O serviço WhatsApp está indisponível. Nenhum dado foi removido; tente novamente quando estiver online.", code: "service_not_ready" }, 503);
      }
    }

    const { data, error } = await admin.rpc("request_organization_deletion", {
      p_requested_by: user.id,
      p_expected_slug: body.expectedSlug.trim(),
    });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("organization_owner_required")) {
        return json({ error: "Somente o proprietário da organização pode solicitar a exclusão integral.", code: "organization_owner_required" }, 403);
      }
      if (message.includes("organization_confirmation_mismatch")) {
        return json({ error: "O identificador digitado não corresponde à organização. Nada foi apagado.", code: "organization_confirmation_mismatch" }, 400);
      }
      if (message.includes("organization_cross_tenant_reference")) {
        return json({ error: "A exclusão foi bloqueada porque há referências cruzadas com outra organização. Nenhum cadastro foi removido.", code: "organization_cross_tenant_reference" }, 409);
      }
      if (message.includes("deletion_owned_by_another_admin")) {
        return json({ error: "A exclusão desta organização já foi iniciada por outro administrador.", code: "deletion_owned_by_another_admin" }, 409);
      }
      console.error("Organization deletion request rejected.", { code: error.code ?? "request_failed" });
      return json({ error: "Não foi possível autorizar a exclusão da organização.", code: "organization_deletion_request_failed" }, 500);
    }
    requestPayload = (data ?? {}) as Record<string, unknown>;
    const { data: storedJob, error: jobError } = await admin
      .from("organization_deletion_jobs")
      .select("id, organization_id, requested_by, organization_name, organization_slug, owner_user_id, member_user_ids, remaining_user_ids, state")
      .eq("id", String(requestPayload.jobId ?? ""))
      .single();
    if (jobError || !storedJob) return json({ error: "Não foi possível recuperar o estado da exclusão.", code: "deletion_job_unavailable" }, 503);
    job = storedJob as DeletionJob;
  } else {
    // A organização pode já ter sido removida durante uma tentativa anterior.
    // O administrador autenticado ainda pode retomar a limpeza dos usuários.
    const { data: pendingJob } = await admin
      .from("organization_deletion_jobs")
      .select("id, organization_id, requested_by, organization_name, organization_slug, owner_user_id, member_user_ids, remaining_user_ids, state")
      .eq("requested_by", user.id)
      .in("state", ["organization_pending", "auth_cleanup_pending", "owner_cleanup_pending"])
      .maybeSingle();
    if (!pendingJob) return json({ error: "Somente o administrador da organização pode excluí-la.", code: "admin_required" }, 403);
    job = pendingJob as DeletionJob;
  }

  if (!job) return json({ error: "Estado de exclusão inválido.", code: "deletion_job_unavailable" }, 503);

  if (job.state === "connections_pending") {
    const connections = requestPayload?.connections;
    if (!Array.isArray(connections)) return json({ error: "Não foi possível listar as conexões da organização.", code: "connections_unavailable" }, 503);
    const { url, token } = getServiceConfig();
    if (!url || !token) return json({ error: "O serviço WhatsApp não está configurado. A exclusão permanece pendente e pode ser retomada.", code: "service_not_configured", complete: false }, 503);
    let serviceResponse: Response;
    try {
      serviceResponse = await fetch(`${url}/organizations/${job.organization_id}/purge`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ confirm: true, connections }),
        cache: "no-store",
        signal: AbortSignal.timeout(280_000),
      });
    } catch {
      return json({ error: "O serviço WhatsApp não respondeu. Nenhum sucesso foi declarado; tente retomar a exclusão.", code: "organization_service_unreachable", complete: false }, 503);
    }
    const serviceResult = await serviceResponse.json().catch(() => ({})) as Record<string, unknown>;
    if (!serviceResponse.ok || serviceResult.complete !== true) {
      return json({
        error: typeof serviceResult.error === "string" ? serviceResult.error : "A limpeza de uma ou mais conexões não foi concluída. Você pode retomar a operação.",
        code: typeof serviceResult.code === "string" ? serviceResult.code : "organization_connection_purge_incomplete",
        failedConnectionId: serviceResult.failedConnectionId ?? null,
        complete: false,
      }, 502);
    }
    const { count, error: remainingError } = await admin
      .from("whatsapp_connections")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", job.organization_id);
    if (remainingError || (count ?? 0) > 0) {
      return json({ error: "Ainda existem conexões cadastradas. A organização não será removida até a verificação ficar vazia.", code: "connections_remaining", complete: false }, 502);
    }
    const { error: stateError } = await admin.from("organization_deletion_jobs")
      .update({ state: "organization_pending", updated_at: new Date().toISOString(), last_error_code: null })
      .eq("id", job.id);
    if (stateError) return json({ error: "As conexões foram limpas, mas não foi possível avançar o estado da exclusão. Tente novamente.", code: "deletion_state_update_failed", complete: false }, 503);
    job.state = "organization_pending";
  }

  if (job.state === "organization_pending") {
    const { error: deleteError } = await admin.from("organizations").delete().eq("id", job.organization_id);
    if (deleteError) {
      await admin.from("organization_deletion_jobs").update({ last_error_code: "organization_delete_failed", updated_at: new Date().toISOString() }).eq("id", job.id);
      return json({ error: "As conexões foram removidas, mas os dados da organização ainda não foram excluídos. Tente novamente.", code: "organization_delete_failed", complete: false }, 503);
    }
    const { error: stateError } = await admin.from("organization_deletion_jobs")
      .update({ state: "auth_cleanup_pending", updated_at: new Date().toISOString(), last_error_code: null })
      .eq("id", job.id);
    if (stateError) return json({ error: "Os dados da organização foram removidos. A limpeza das contas dos membros precisa ser retomada.", code: "auth_cleanup_state_pending", complete: false }, 503);
    job.state = "auth_cleanup_pending";
  }

  if (job.state === "auth_cleanup_pending") {
    const remaining = [...(job.remaining_user_ids ?? job.member_user_ids)].filter((id) => id !== job.owner_user_id);
    for (const memberId of remaining) {
      const error = await deleteAuthUserIfPresent(admin, memberId);
      if (error) {
        const keep = remaining.slice(remaining.indexOf(memberId));
        await admin.from("organization_deletion_jobs").update({
          remaining_user_ids: keep,
          last_error_code: "member_auth_delete_failed",
          updated_at: new Date().toISOString(),
        }).eq("id", job.id);
        return json({ error: "Os dados da organização foram apagados, mas a remoção de todas as contas dos membros ainda não terminou. Tente novamente.", code: "member_auth_delete_failed", complete: false }, 503);
      }
    }
    const { error: stateError } = await admin.from("organization_deletion_jobs").update({
      state: "owner_cleanup_pending",
      remaining_user_ids: [job.owner_user_id],
      last_error_code: null,
      updated_at: new Date().toISOString(),
    }).eq("id", job.id);
    if (stateError) return json({ error: "As contas dos membros foram removidas; a conta administradora ainda precisa ser excluída.", code: "owner_cleanup_state_pending", complete: false }, 503);
    job.state = "owner_cleanup_pending";
  }

  if (job.state === "owner_cleanup_pending") {
    const error = await deleteAuthUserIfPresent(admin, job.owner_user_id);
    if (error) {
      await admin.from("organization_deletion_jobs").update({ last_error_code: "owner_auth_delete_failed", updated_at: new Date().toISOString() }).eq("id", job.id);
      return json({ error: "A organização e os membros foram removidos, mas a conta administradora ainda não foi excluída. A operação pode ser retomada.", code: "owner_auth_delete_failed", complete: false }, 503);
    }
    const { error: completeError } = await admin.from("organization_deletion_jobs").update({
      state: "complete",
      organization_id: "00000000-0000-0000-0000-000000000000",
      requested_by: "00000000-0000-0000-0000-000000000000",
      organization_name: "Excluída",
      organization_slug: "excluida",
      owner_user_id: "00000000-0000-0000-0000-000000000000",
      member_user_ids: [],
      remaining_user_ids: [],
      last_error_code: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", job.id);
    if (completeError) {
      console.error("Organization deletion completed but job finalization failed.", { code: "job_finalize_failed" });
      return json({ error: "A exclusão foi executada, mas a confirmação final não pôde ser registrada.", code: "job_finalize_failed", complete: false }, 503);
    }
    return json({ ok: true, complete: true, message: "Organização, conexões, dados e contas dos membros excluídos permanentemente." });
  }

  return json({ ok: true, complete: job.state === "complete", state: job.state });
}
