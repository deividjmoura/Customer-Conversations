"use client";

import { useMemo, useState } from "react";
import type { QuickReply } from "@/lib/types";
import { validateQuickReplyInput } from "@/lib/quick-replies";
import { createClient } from "@/lib/supabase/client";
import { Button, IconButton } from "@/components/ui/button";
import { Field, SearchInput, TextArea, TextInput } from "@/components/ui/inputs";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { EmptyState } from "@/components/ui/feedback";
import { List, ListItem, ListRowActions } from "@/components/ui/list";
import { Kbd } from "@/components/ui/kbd";
import { PencilIcon, PlusIcon, SparklesIcon, TrashIcon } from "@/components/ui/icons";

interface QuickReplyManagerProps {
  open: boolean;
  organizationId: string | null;
  quickReplies: QuickReply[];
  onClose: () => void;
  onChanged: () => void;
}

export function QuickReplyManager({
  open,
  organizationId,
  quickReplies,
  onClose,
  onChanged,
}: QuickReplyManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [shortcut, setShortcut] = useState("");
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [deletingReply, setDeletingReply] = useState<QuickReply | null>(null);

  const filtered = useMemo(() => {
    const query = search.trim().replace(/^\//, "").toLowerCase();
    if (!query) return quickReplies;
    return quickReplies.filter(
      (reply) =>
        reply.shortcut.toLowerCase().includes(query) ||
        reply.content.toLowerCase().includes(query),
    );
  }, [quickReplies, search]);

  const reset = () => {
    setEditingId(null);
    setShortcut("");
    setShortcutError(null);
    setContent("");
    setError(null);
  };

  const startEdit = (reply: QuickReply) => {
    setEditingId(reply.id);
    setShortcut(reply.shortcut);
    setShortcutError(null);
    setContent(reply.content);
    setError(null);
    window.requestAnimationFrame(() => {
      document.getElementById("quick-reply-shortcut")?.focus({ preventScroll: true });
    });
  };

  const handleShortcutChange = (raw: string) => {
    const withoutSlash = raw.replace(/^\/+/, "");
    if (/[^\w.-]/.test(withoutSlash)) {
      setShortcutError("Use apenas letras sem acento, números, ponto ou hífen.");
    } else {
      setShortcutError(null);
    }
    setShortcut(withoutSlash.replace(/[^\w.-]/g, ""));
    if (error) setError(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateQuickReplyInput({ shortcut, content });
    if (!validation.ok) {
      setError(validation.error ?? "Dados inválidos.");
      return;
    }
    if (!organizationId) {
      setError("Organização não identificada.");
      return;
    }
    const supabase = createClient();
    if (!supabase) {
      setError("Supabase não configurado.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        shortcut: shortcut.trim(),
        content: content.trim(),
        updated_at: new Date().toISOString(),
      };
      const { error: writeError } = editingId
        ? await supabase
            .from("quick_replies")
            .update(payload)
            .eq("id", editingId)
            .eq("organization_id", organizationId)
        : await supabase
            .from("quick_replies")
            .insert({ ...payload, organization_id: organizationId });
      if (writeError) {
        setError(
          writeError.code === "23505"
            ? "Já existe uma resposta rápida com esse atalho."
            : "Não foi possível salvar a resposta rápida.",
        );
        return;
      }
      reset();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (reply: QuickReply) => {
    if (!organizationId) return;
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const { error: deleteError } = await supabase
        .from("quick_replies")
        .delete()
        .eq("id", reply.id)
        .eq("organization_id", organizationId);
      if (deleteError) {
        setError("Não foi possível excluir a resposta rápida.");
        return;
      }
      if (editingId === reply.id) reset();
      setDeletingReply(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog
        className="wa-workspace"
        open={open}
        onClose={onClose}
        title="Respostas rápidas"
        description="Digite / no campo de mensagem para inserir. O texto preenche o rascunho e nunca é enviado automaticamente."
        icon={<SparklesIcon />}
        size="quick-replies"
        footer={
          <>
            <span className="mr-auto text-aux tabular-nums text-ink-3">
              {quickReplies.length}{" "}
              {quickReplies.length === 1 ? "atalho cadastrado" : "atalhos cadastrados"}
            </span>
            <Button variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          </>
        }
      >
        <div className="grid gap-6 md:grid-cols-[340px_minmax(0,1fr)]">
          {/* Coluna esquerda (340px): formulário de criação / edição */}
          <form
            id="quick-reply-form"
            onSubmit={save}
            className="flex flex-col gap-4 rounded-lg border border-line bg-surface-2 p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-body font-semibold text-ink">
                {editingId ? "Editar atalho" : "Novo atalho"}
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={reset}
                  className="text-caption font-semibold text-primary hover:underline"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <Field
              label="Atalho"
              htmlFor="quick-reply-shortcut"
              hint="Sem barra nem espaços. Ex.: saudacao"
              error={shortcutError}
            >
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-body font-semibold text-ink-3">
                  /
                </span>
                <TextInput
                  id="quick-reply-shortcut"
                  value={shortcut}
                  maxLength={40}
                  aria-invalid={Boolean(shortcutError)}
                  className="pl-7 font-mono"
                  onChange={(event) => handleShortcutChange(event.target.value)}
                  placeholder="saudacao"
                />
              </div>
            </Field>

            <Field
              label="Mensagem"
              htmlFor="quick-reply-content"
              count={content.length}
              maxCount={2000}
              error={error}
            >
              <TextArea
                id="quick-reply-content"
                value={content}
                maxLength={2000}
                rows={5}
                aria-invalid={Boolean(error)}
                onChange={(event) => {
                  setContent(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Olá! Tudo bem? Como posso ajudar hoje?"
              />
            </Field>

            <Button
              type="submit"
              variant="primary"
              loading={busy && !deletingReply}
              disabled={busy}
              className="w-full"
            >
              <PlusIcon className="h-4 w-4" />
              {editingId ? "Salvar alterações" : "Salvar atalho"}
            </Button>
          </form>

          {/* Coluna direita: busca + lista unificada */}
          <div className="flex min-w-0 flex-col gap-3">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Buscar por /atalho ou texto"
              label="Buscar respostas rápidas"
            />

            {filtered.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line bg-surface-2">
                <EmptyState
                  compact
                  icon={<SparklesIcon />}
                  title={
                    quickReplies.length === 0
                      ? "Nenhum atalho cadastrado"
                      : "Nenhum resultado para a busca"
                  }
                  description={
                    quickReplies.length === 0
                      ? "Crie respostas rápidas ao lado para inserir com / na conversa."
                      : "Ajuste o termo pesquisado ou cadastre um novo atalho."
                  }
                />
              </div>
            ) : (
              <List className="max-h-[340px] overflow-y-auto" aria-label="Atalhos cadastrados">
                {filtered.map((reply) => (
                  <ListItem key={reply.id} className="py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <Kbd>/{reply.shortcut}</Kbd>
                        <p className="mt-1.5 line-clamp-2 text-aux leading-5 text-ink-2">
                          {reply.content}
                        </p>
                      </div>

                      <ListRowActions className="shrink-0">
                        <IconButton
                          label={`Editar /${reply.shortcut}`}
                          size="icon-sm"
                          onClick={() => startEdit(reply)}
                        >
                          <PencilIcon className="h-4 w-4" />
                        </IconButton>
                        <IconButton
                          label={`Excluir /${reply.shortcut}`}
                          size="icon-sm"
                          onClick={() => setDeletingReply(reply)}
                          className="hover:text-danger"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </IconButton>
                      </ListRowActions>
                    </div>
                  </ListItem>
                ))}
              </List>
            )}
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingReply)}
        onCancel={() => setDeletingReply(null)}
        onConfirm={() => {
          if (deletingReply) void remove(deletingReply);
        }}
        title="Excluir atalho"
        description={
          deletingReply
            ? `Tem certeza que deseja excluir o atalho “/${deletingReply.shortcut}”?`
            : ""
        }
        confirmLabel="Excluir atalho"
        busy={busy}
        tone="danger"
      />
    </>
  );
}
