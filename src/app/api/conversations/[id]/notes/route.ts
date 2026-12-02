import { NextResponse, type NextRequest } from "next/server";
import { requireMemberRequest } from "@/lib/whatsapp/admin-guard";

export const dynamic = "force-dynamic";
type NoteBody = { noteId?: unknown; content?: unknown };

function parseBody(value: unknown): NoteBody | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as NoteBody : null;
}
function validId(value: string): boolean { return /^[0-9a-f-]{36}$/i.test(value); }

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!validId(id)) return NextResponse.json({ error: "Identificador de conversa inválido." }, { status: 400 });
  const { data, error } = await guard.supabase.rpc("list_customer_notes", { p_conversation_id: id });
  if (error) {
    if (error.message?.includes("conversation_not_found")) return NextResponse.json({ error: "Conversa não encontrada." }, { status: 404 });
    console.error("Customer notes list failed.", { code: error.message?.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível carregar as notas do cliente." }, { status: 500 });
  }
  return NextResponse.json({ notes: data ?? [] }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  let body: NoteBody | null = null;
  try { body = parseBody(await request.json()); } catch { /* valida abaixo */ }
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  if (!validId(id) || !content || content.length > 4000) {
    return NextResponse.json({ error: "A nota deve conter entre 1 e 4.000 caracteres." }, { status: 400 });
  }
  const { data, error } = await guard.supabase.rpc("create_customer_note", { p_conversation_id: id, p_content: content });
  if (error) {
    if (error.message?.includes("conversation_not_found")) return NextResponse.json({ error: "Conversa não encontrada." }, { status: 404 });
    console.error("Customer note creation failed.", { code: error.message?.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível salvar a nota." }, { status: 500 });
  }
  return NextResponse.json({ note: Array.isArray(data) ? data[0] : data }, { status: 201, headers: { "cache-control": "no-store" } });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  let body: NoteBody | null = null;
  try { body = parseBody(await request.json()); } catch { /* valida abaixo */ }
  const noteId = typeof body?.noteId === "string" ? body.noteId : "";
  const content = typeof body?.content === "string" ? body.content.trim() : "";
  if (!validId(id) || !validId(noteId) || !content || content.length > 4000) {
    return NextResponse.json({ error: "Dados da nota inválidos." }, { status: 400 });
  }
  const { data, error } = await guard.supabase.rpc("update_customer_note", {
    p_conversation_id: id, p_note_id: noteId, p_content: content,
  });
  if (error) {
    if (error.message?.includes("note_not_found_or_forbidden")) return NextResponse.json({ error: "Nota não encontrada ou sem permissão para editá-la." }, { status: 404 });
    console.error("Customer note update failed.", { code: error.message?.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível atualizar a nota." }, { status: 500 });
  }
  return NextResponse.json({ note: Array.isArray(data) ? data[0] : data }, { headers: { "cache-control": "no-store" } });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMemberRequest(request);
  if (!guard.ok) return guard.response;
  const { id } = await params;
  let body: NoteBody | null = null;
  try { body = parseBody(await request.json()); } catch { /* valida abaixo */ }
  const noteId = typeof body?.noteId === "string" ? body.noteId : "";
  if (!validId(id) || !validId(noteId)) return NextResponse.json({ error: "Identificador da nota inválido." }, { status: 400 });
  const { error } = await guard.supabase.rpc("delete_customer_note", { p_conversation_id: id, p_note_id: noteId });
  if (error) {
    if (error.message?.includes("note_not_found_or_forbidden")) return NextResponse.json({ error: "Nota não encontrada ou sem permissão para excluí-la." }, { status: 404 });
    console.error("Customer note deletion failed.", { code: error.message?.slice(0, 80) });
    return NextResponse.json({ error: "Não foi possível excluir a nota." }, { status: 500 });
  }
  return NextResponse.json({ deleted: true }, { headers: { "cache-control": "no-store" } });
}
