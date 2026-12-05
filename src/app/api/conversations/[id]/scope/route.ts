import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveConversationContactName } from "@/lib/whatsapp/contact-name";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ScopeConversationRow = {
  id: string;
  whatsapp_connection_id: string;
  archived_at: string | null;
  chat_type: "direct" | "group" | "broadcast" | null;
  chat_name: string | null;
  customers: { name: string | null; phone_number: string | null } | { name: string | null; phone_number: string | null }[] | null;
  sellers: { name: string | null } | { name: string | null }[] | null;
  whatsapp_connections: { phone_number: string | null } | { phone_number: string | null }[] | null;
};

function unwrapRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Metadados protegidos por RLS para roteamento de notificações entre conexões.
 * Consulta `conversations` + joins diretos (O(1) por PK), evitando a view
 * `conversation_summaries` que executava `COUNT(*)` em `messages`.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({}, { status: 400 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({}, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({}, { status: 401 });

  const { data, error } = await supabase
    .from("conversations")
    .select(
      "id, whatsapp_connection_id, archived_at, chat_type, chat_name, customers(name,phone_number), sellers!inner(name), whatsapp_connections!inner(phone_number)",
    )
    .eq("id", id)
    .maybeSingle();

  if (error || !data) return NextResponse.json({}, { status: 404 });

  const row = data as unknown as ScopeConversationRow;
  const customer = unwrapRelation(row.customers);
  const seller = unwrapRelation(row.sellers);
  const connection = unwrapRelation(row.whatsapp_connections);

  return NextResponse.json(
    {
      id: row.id,
      whatsapp_connection_id: row.whatsapp_connection_id,
      archived_at: row.archived_at ?? null,
      customer_name: resolveConversationContactName(row.chat_type ?? undefined, row.chat_name, customer?.name),
      customer_phone: customer?.phone_number ?? "",
      seller_name: seller?.name ?? "",
      connection_phone: connection?.phone_number ?? "",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
