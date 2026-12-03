import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** RLS-protected metadata only, used to route notifications across inboxes. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({}, { status: 400 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({}, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({}, { status: 401 });
  const { data, error } = await supabase.from("conversation_summaries")
    .select("id, whatsapp_connection_id, archived_at, customer_name, customer_phone, seller_name, connection_phone")
    .eq("id", id).maybeSingle();
  if (error || !data) return NextResponse.json({}, { status: 404 });
  return NextResponse.json(data, { headers: { "cache-control": "no-store" } });
}
