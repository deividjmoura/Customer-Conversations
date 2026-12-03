import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseEnv, isSupabaseConfigured } from "./config";

/**
 * Atualiza a sessão do Supabase nos cookies e retorna o cliente e o usuário.
 * Em modo "demo" (sem Supabase configurado), apenas encaminha a
 * requisição sem tentar autenticar.
 */
export async function updateSession(request: NextRequest): Promise<{
  response: NextResponse;
  supabase: SupabaseClient | null;
  user: User | null;
}> {
  let response = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    return { response, supabase: null, user: null };
  }

  const { url, anonKey } = getSupabaseEnv();

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Renova a sessão uma única vez por requisição (importante para RLS e cookies de auth).
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return { response, supabase, user };
}
