import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem da solicitação não autorizada." },
      { status: 403, headers: { "cache-control": "no-store" } },
    );
  }

  if (isSupabaseConfigured()) {
    try {
      const supabase = await createClient();
      if (!supabase) throw new Error("supabase_session_client_unavailable");

      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    } catch {
      return NextResponse.json(
        { ok: false, error: "Não foi possível encerrar a sessão. Tente novamente.", code: "logout_failed" },
        { status: 503, headers: { "cache-control": "no-store" } },
      );
    }
  }

  return NextResponse.json(
    { ok: true },
    { status: 200, headers: { "cache-control": "no-store" } },
  );
}
