import { NextResponse, type NextRequest } from "next/server";
import { getConversationMessages } from "@/lib/data/conversations";

export const dynamic = "force-dynamic";

function parseBefore(value: string | null): { ok: true; value: string | null } | { ok: false } {
  if (!value) return { ok: true, value: null };
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return { ok: false };
  return { ok: true, value: new Date(parsed).toISOString() };
}

/**
 * Histórico paginado, em ordem cronológica crescente.
 *
 * Query: `limit` (1..200), `before` (ISO de sent_at) e `beforeId` (uuid de
 * desempate). `hasMore` e `nextBefore` permitem carregar as mensagens
 * anteriores sem duplicar nem pular linhas.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "ID inválido." }, { status: 400 });
  }

  const url = new URL(request.url);
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw === null ? undefined : Number(limitRaw);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
    return NextResponse.json({ error: "Limite de mensagens inválido." }, { status: 400 });
  }

  const before = parseBefore(url.searchParams.get("before"));
  if (!before.ok) {
    return NextResponse.json({ error: "Cursor de paginação inválido." }, { status: 400 });
  }

  const { messages, hasMore, nextBefore, nextBeforeId, error } = await getConversationMessages(id, {
    limit,
    before: before.value,
    beforeId: url.searchParams.get("beforeId"),
  });

  if (error) {
    const status = error === "Conversa não encontrada." ? 404 : 500;
    return NextResponse.json({ error }, { status });
  }

  return NextResponse.json({ messages, hasMore, nextBefore, nextBeforeId });
}
