import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

/** Optional for legacy API clients; the inbox always sends this expected scope.
 * RLS and existing RPC authorization remain mandatory independently of this header.
 */
export async function guardConversationScope(request: Request, supabase: SupabaseClient, conversationId: string) {
  const expected = request.headers.get("x-whatsapp-connection-id");
  if (expected === null) return null;
  if (!/^[0-9a-f-]{36}$/i.test(expected)) {
    return NextResponse.json({ error: "Conexão inválida." }, { status: 400 });
  }
  const { data, error } = await supabase.from("conversations").select("id")
    .eq("id", conversationId).eq("whatsapp_connection_id", expected).maybeSingle();
  if (error || !data) {
    return NextResponse.json({ error: "A conversa não pertence à conexão selecionada." }, { status: 409 });
  }
  return null;
}
