"use client";

import { useEffect, useState } from "react";
import type { ConversationSummary, ConversationStatus } from "@/lib/types";
import { formatFullDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Select, TextArea } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";

interface CustomerNote {
  id: string;
  content: string;
  author_id: string;
  author_name: string;
  created_at: string;
  updated_at: string;
}

interface CustomerCrmSectionProps {
  conversation: ConversationSummary;
  mode: "supabase" | "demo";
  onChanged: () => void;
}

const STATUS_OPTIONS = [
  { value: "open", label: "Em aberto" },
  { value: "pending", label: "Pendente" },
  { value: "resolved", label: "Concluído" },
  { value: "closed", label: "Encerrado" },
];

async function readError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({})) as { error?: string };
  return body.error || fallback;
}

export function CustomerCrmSection({ conversation, mode, onChanged }: CustomerCrmSectionProps) {
  const [notes, setNotes] = useState<CustomerNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "supabase") {
      setNotes([]);
      return;
    }
    let active = true;
    setNotesLoading(true);
    setError(null);
    fetch(`/api/conversations/${conversation.id}/notes`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await readError(response, "Não foi possível carregar as notas."));
        return response.json() as Promise<{ notes?: CustomerNote[] }>;
      })
      .then((body) => { if (active) setNotes(body.notes ?? []); })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : "Falha ao carregar notas."); })
      .finally(() => { if (active) setNotesLoading(false); });
    return () => { active = false; };
  }, [conversation.id, mode]);

  const updateWorkflow = async (payload: { status?: ConversationStatus; markUnread?: boolean }) => {
    setWorkflowBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível atualizar o atendimento."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao atualizar o atendimento.");
    } finally {
      setWorkflowBusy(false);
    }
  };

  const markReadOrUnread = async () => {
    if (conversation.unread_count === 0) {
      await updateWorkflow({ markUnread: true });
      return;
    }
    setWorkflowBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/read`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível marcar como lida."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao atualizar a leitura.");
    } finally {
      setWorkflowBusy(false);
    }
  };

  const createNote = async () => {
    const content = draft.trim();
    if (!content || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível salvar a nota."));
      const body = await response.json() as { note?: CustomerNote };
      if (body.note) setNotes((previous) => [body.note!, ...previous]);
      setDraft("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar a nota.");
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (noteId: string) => {
    const content = editingContent.trim();
    if (!content || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/notes`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ noteId, content }),
      });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível atualizar a nota."));
      const body = await response.json() as { note?: CustomerNote };
      if (body.note) setNotes((previous) => previous.map((note) => note.id === noteId ? body.note! : note));
      setEditingId(null);
      setEditingContent("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao atualizar a nota.");
    } finally {
      setSaving(false);
    }
  };

  const deleteNote = async (noteId: string) => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/notes`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ noteId }),
      });
      if (!response.ok) throw new Error(await readError(response, "Não foi possível excluir a nota."));
      setNotes((previous) => previous.filter((note) => note.id !== noteId));
      setDeletingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao excluir a nota.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="border-t border-line px-4 py-3.5">
        <div className="mb-2 flex items-center gap-1.5">
          <h3 className="eyebrow flex-1">Gestão do atendimento</h3>
        </div>
        {mode === "supabase" ? (
          <div className="space-y-2.5">
            <div>
              <p className="mb-1 text-[11px] text-ink-subtle">Status</p>
              <Select
                aria-label="Status do atendimento"
                value={conversation.status}
                disabled={workflowBusy}
                onChange={(event) => void updateWorkflow({ status: event.target.value as ConversationStatus })}
                options={STATUS_OPTIONS}
                className="w-full"
              />
            </div>
            <Button size="sm" variant="secondary" className="w-full" disabled={workflowBusy} onClick={() => void markReadOrUnread()}>
              {conversation.unread_count > 0 ? "Marcar como lida" : "Marcar como não lida"}
            </Button>
            <p className="text-[10.5px] leading-4 text-ink-faint">
              Concluídas ficam na coluna Concluídas; mensagens não lidas retornam à fila de atenção.
            </p>
          </div>
        ) : (
          <p className="text-[11.5px] leading-5 text-ink-subtle">A gestão do atendimento fica disponível no modo conectado.</p>
        )}
      </section>

      <section className="border-t border-line px-4 py-3.5">
        <div className="mb-2 flex items-center gap-1.5">
          <h3 className="eyebrow flex-1">Notas do CRM</h3>
          <span className="text-[10px] tabular-nums text-ink-faint">{notes.length}</span>
        </div>
        {mode === "supabase" ? (
          <>
            <div className="space-y-2">
              <TextArea
                value={draft}
                onChange={(event) => setDraft(event.target.value.slice(0, 4000))}
                placeholder="Registre um contexto importante sobre este cliente…"
                rows={3}
                maxLength={4000}
                aria-label="Nova nota do CRM"
                className="min-h-20 text-[12px]"
              />
              <div className="flex items-center justify-between">
                <span className="text-[10px] tabular-nums text-ink-faint">{draft.length}/4000</span>
                <Button size="sm" disabled={!draft.trim() || saving} onClick={() => void createNote()}>
                  {saving ? "Salvando…" : "Adicionar nota"}
                </Button>
              </div>
            </div>

            <div className="mt-3 space-y-2">
              {notesLoading ? (
                <p className="py-2 text-[11.5px] text-ink-subtle">Carregando notas…</p>
              ) : notes.length === 0 ? (
                <p className="rounded-card border border-dashed border-line px-3 py-3 text-[11.5px] leading-5 text-ink-subtle">
                  Nenhuma nota registrada para este cliente.
                </p>
              ) : notes.map((note) => (
                <article key={note.id} className="rounded-card border border-line bg-raised/60 p-3">
                  {editingId === note.id ? (
                    <div className="space-y-2">
                      <TextArea
                        value={editingContent}
                        onChange={(event) => setEditingContent(event.target.value.slice(0, 4000))}
                        rows={3}
                        maxLength={4000}
                        aria-label="Editar nota"
                      />
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditingId(null)}>Cancelar</Button>
                        <Button size="sm" disabled={!editingContent.trim() || saving} onClick={() => void saveEdit(note.id)}>Salvar</Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap break-words text-[12px] leading-5 text-ink">{note.content}</p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-ink-faint">
                          {note.author_name} · {formatFullDateTime(note.created_at)}
                          {note.updated_at !== note.created_at ? " · editada" : ""}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            className="text-[10.5px] font-medium text-ink-subtle hover:text-ink"
                            onClick={() => { setEditingId(note.id); setEditingContent(note.content); setDeletingId(null); }}
                          >Editar</button>
                          <button
                            type="button"
                            className="text-[10.5px] font-medium text-danger hover:underline"
                            onClick={() => setDeletingId(deletingId === note.id ? null : note.id)}
                          >Excluir</button>
                        </div>
                      </div>
                      {deletingId === note.id && (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-control bg-danger-soft px-2.5 py-2">
                          <span className="text-[10.5px] text-danger">Excluir esta nota?</span>
                          <div className="flex gap-1">
                            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDeletingId(null)}>Cancelar</Button>
                            <Button size="sm" variant="danger" disabled={saving} onClick={() => void deleteNote(note.id)}>Confirmar</Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </article>
              ))}
            </div>
          </>
        ) : (
          <p className="rounded-card border border-dashed border-line px-3 py-3 text-[11.5px] leading-5 text-ink-subtle">
            Notas do CRM ficam disponíveis no modo conectado ao Supabase.
          </p>
        )}
        {error && <Alert tone="danger" className="mt-2">{error}</Alert>}
      </section>
    </>
  );
}
