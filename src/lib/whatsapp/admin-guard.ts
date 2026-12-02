import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";

export type AdminGuardResult =
  | { ok: false; response: NextResponse }
  | { ok: true; supabase: SupabaseClient; userId: string };

/**
 * Guarda comum das rotas administrativas de WhatsApp:
 * 1. bloqueia origem cross-site;
 * 2. exige sessão autenticada;
 * 3. exige papel `admin` na organização.
 */
export async function requireAdminRequest(request: NextRequest): Promise<AdminGuardResult> {
  if (!isSameOriginRequest(request)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 }),
    };
  }

  const supabase = await createClient();
  if (!supabase) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Supabase não configurado." }, { status: 503 }),
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Faça login para conectar o WhatsApp." }, { status: 401 }),
    };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();
  if (profile?.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Somente administradores podem gerenciar as conexões do WhatsApp." },
        { status: 403 },
      ),
    };
  }

  return { ok: true, supabase, userId: user.id };
}

/** Guarda de leitura: qualquer membro da organização autenticado. */
export async function requireMemberRequest(request: NextRequest): Promise<AdminGuardResult> {
  if (!isSameOriginRequest(request)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 }),
    };
  }
  const supabase = await createClient();
  if (!supabase) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Supabase não configurado." }, { status: 503 }),
    };
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Faça login para continuar." }, { status: 401 }),
    };
  }
  return { ok: true, supabase, userId: user.id };
}
