"use client";

import { useEffect, useState } from "react";
import type { ConversationSummary, ConversationStatus } from "@/lib/types";
import { CONVERSATION_STATUS_LABELS } from "@/lib/types";
import { formatFullDateTime } from "@/lib/format";
import { conversationTone } from "@/lib/status";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, TextArea, type SelectOption } from "@/components/ui/inputs";
import { Alert, Spinner } from "@/components/ui/feedback";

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
  tagsSlot?: React.ReactNode;
}

const STATUS_OPTIONS: SelectOption[] = [
  { value: "open", label: "Em aberto", dotTone: "accent" },
  { value: "pending", label: "Pendente", dotTone: "warning" },
  { value: "resolved", label: "Concluído", dotTone: "success" },
  { value: "closed", label: "Encerrado", dotTone: "neutral" },
];

async function readError(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return body.error || fallback;
}

export function CustomerCrmSection({
  conversation,
  mode,
  onChanged,
  tagsSlot,
}: CustomerCrmSectionProps) {
  const [notes, setNotes] = useState<CustomerNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatType = conversation.chat_type ?? "direct";

  useEffect(() => {
    if (mode !== "supabase" || chatType !== "direct") {
      setNotes([]);
      setNotesLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setNotesLoading(true);
    setError(null);
    fetch(`/api/conversations/${conversation.id}/notes`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(await readError(response, "Não foi possível carregar as notas."));
        }
        return response.json() as Promise<{ notes?: CustomerNote[] }>;
      })
      .then((body) => {
        if (active) setNotes(body.notes ?? []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Falha ao carregar notas.");
      })
      .finally(() => {
        if (active) setNotesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversation.id, mode, chatType]);

  const updateWorkflow = async (payload: {
    status?: ConversationStatus;
    markUnread?: boolean;
  }) => {
    setWorkflowBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/conversations/${conversation.id}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(await readError(response, "Não foi possível atualizar o atendimento."));
      }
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
      if (!response.ok) {
        throw new Error(await readError(response, "Não foi possível marcar como lida."));
      }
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
      if (!response.ok) {
        throw new Error(await readError(response, "Não foi possível salvar a nota."));
      }
      const body = (await response.json()) as { note?: CustomerNote };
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
      if (!response.ok) {
        throw new Error(await readError(response, "Não foi possível atualizar a nota."));
      }
      const body = (await response.json()) as { note?: CustomerNote };
      if (body.note) {
        setNotes((previous) =>
          previous.map((note) => (note.id === noteId ? body.note! : note)),
        );
      }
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
      if (!response.ok) {
        throw new Error(await readError(response, "Não foi possível excluir a nota."));
      }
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
      {/* 2. Status */}
      <section className="border-t border-line p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-ink">Status</h3>
          {workflowBusy && (
            <span className="inline-flex items-center gap-1.5 text-caption text-ink-3">
              <Spinner className="h-3.5 w-3.5" />
              Salvando…
            </span>
          )}
        </div>

        {mode === "supabase" ? (
          <div className="space-y-3">
            <Select
              aria-label="Status do atendimento"
              value={conversation.status}
              disabled={workflowBusy}
              onChange={(event) =>
                void updateWorkflow({ status: event.target.value as ConversationStatus })
              }
              options={STATUS_OPTIONS}
              className="w-full"
            />
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              disabled={workflowBusy}
              onClick={() => void markReadOrUnread()}
            >
              {conversation.unread_count > 0 ? "Marcar como lida" : "Marcar como não lida"}
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface-2 px-3.5 py-2.5">
            <StatusPill
              tone={conversationTone(conversation.status)}
              label={CONVERSATION_STATUS_LABELS[conversation.status]}
            />
            <span className="text-caption text-ink-3">Modo demonstração</span>
          </div>
        )}
      </section>

      {/* 3. Etiquetas (injetadas na ordem do painel) */}
      {tagsSlot}

      {/* 4. Notas internas */}
      <section className="border-t border-line p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-ink">Notas internas</h3>
          {notes.length > 0 && <span className="count-badge">{notes.length}</span>}
        </div>

        {chatType !== "direct" ? (
          <p className="rounded-md border border-dashed border-line px-3.5 py-3 text-aux leading-5 text-ink-3">
            Notas de cliente não se aplicam a grupos e listas de transmissão.
          </p>
        ) : mode === "supabase" ? (
          <>
            <div className="space-y-2">
              <TextArea
                value={draft}
                onChange={(event) => setDraft(event.target.value.slice(0, 4000))}
                placeholder="Registre um contexto importante sobre este cliente…"
                rows={3}
                maxLength={4000}
                aria-label="Nova nota interna"
                className="min-h-20"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption tabular-nums text-ink-3">
                  {draft.length}/4000
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  loading={saving && !editingId && !deletingId}
                  disabled={!draft.trim() || saving}
                  onClick={() => void createNote()}
                >
                  Registrar nota
                </Button>
              </div>
            </div>

            <div className="mt-4 space-y-2.5">
              {notesLoading ? (
                <p className="py-2 text-aux text-ink-3">Carregando notas…</p>
              ) : notes.length === 0 ? (
                <p className="rounded-md border border-dashed border-line px-3.5 py-3 text-aux leading-5 text-ink-3">
                  Nenhuma nota registrada para este contato.
                </p>
              ) : (
                notes.map((note) => (
                  <article
                    key={note.id}
                    className="rounded-md border border-line bg-surface-2 p-3"
                  >
                    {editingId === note.id ? (
                      <div className="space-y-2">
                        <TextArea
                          value={editingContent}
                          onChange={(event) =>
                            setEditingContent(event.target.value.slice(0, 4000))
                          }
                          rows={3}
                          maxLength={4000}
                          aria-label="Editar nota"
                        />
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={saving}
                            onClick={() => setEditingId(null)}
                          >
                            Cancelar
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={!editingContent.trim() || saving}
                            onClick={() => void saveEdit(note.id)}
                          >
                            Salvar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap break-words text-aux leading-5 text-ink">
                          {note.content}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-caption tabular-nums text-ink-3">
                            {note.author_name} · {formatFullDateTime(note.created_at)}
                            {note.updated_at !== note.created_at ? " · editada" : ""}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              className="text-caption font-semibold text-ink-2 hover:text-ink"
                              onClick={() => {
                                setEditingId(note.id);
                                setEditingContent(note.content);
                                setDeletingId(null);
                              }}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className="text-caption font-semibold text-danger hover:underline"
                              onClick={() =>
                                setDeletingId(deletingId === note.id ? null : note.id)
                              }
                            >
                              Excluir
                            </button>
                          </div>
                        </div>

                        {deletingId === note.id && (
                          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-control border border-danger-border bg-danger-tint px-3 py-2">
                            <span className="text-caption font-medium text-danger">
                              Excluir esta nota?
                            </span>
                            <div className="flex gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={saving}
                                onClick={() => setDeletingId(null)}
                              >
                                Cancelar
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={saving}
                                onClick={() => void deleteNote(note.id)}
                              >
                                Confirmar
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </article>
                ))
              )}
            </div>
          </>
        ) : (
          <p className="rounded-md border border-dashed border-line px-3.5 py-3 text-aux leading-5 text-ink-3">
            Notas internas ficam disponíveis quando conectado ao banco de dados.
          </p>
        )}

        {error && (
          <Alert tone="danger" className="mt-3">
            {error}
          </Alert>
        )}
      </section>
    </>
  );
}
