"use client";

import { useMemo, useState } from "react";
import type { QuickReply } from "@/lib/types";
import { validateQuickReplyInput } from "@/lib/quick-replies";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/button";
import { Field, SearchInput, TextArea, TextInput } from "@/components/ui/inputs";
import { Modal } from "@/components/ui/overlay";
import { EmptyState, Spinner } from "@/components/ui/feedback";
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
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return quickReplies;
    return quickReplies.filter(
      (reply) =>
        reply.shortcut.toLowerCase().includes(query) || reply.content.toLowerCase().includes(query),
    );
  }, [quickReplies, search]);

  const reset = () => {
    setEditingId(null);
    setShortcut("");
    setContent("");
    setError(null);
  };

  const startEdit = (reply: QuickReply) => {
    setEditingId(reply.id);
    setShortcut(reply.shortcut);
    setContent(reply.content);
    setError(null);
    setConfirmingId(null);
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
        : await supabase.from("quick_replies").insert({ ...payload, organization_id: organizationId });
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
      setConfirmingId(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Respostas rápidas"
      description="Digite / no campo de mensagem para inserir. O texto preenche o rascunho e nunca é enviado automaticamente."
      icon={<SparklesIcon className="h-4 w-4" />}
      size="xl"
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-ink-subtle">
            {quickReplies.length} {quickReplies.length === 1 ? "resposta" : "respostas"}
          </span>
          {editingId && (
            <Button variant="ghost" size="sm" onClick={reset}>
              Cancelar edição
            </Button>
          )}
          <Button type="submit" form="quick-reply-form" size="sm" disabled={busy} className="min-w-32">
            {busy ? <Spinner className="h-3.5 w-3.5" /> : <PlusIcon className="h-3.5 w-3.5" />}
            {editingId ? "Salvar alterações" : "Criar resposta"}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[1.1fr_1fr]">
        <div className="min-w-0">
          <SearchInput value={search} onChange={setSearch} placeholder="Buscar por atalho ou texto" />
          <div className="mt-2 max-h-[19rem] overflow-y-auto rounded-card border border-line">
            {filtered.length === 0 ? (
              <EmptyState
                compact
                icon={<SparklesIcon />}
                title={quickReplies.length === 0 ? "Nenhuma resposta criada" : "Nada encontrado"}
                description={
                  quickReplies.length === 0
                    ? "Crie a primeira resposta ao lado."
                    : "Ajuste a busca ou crie uma nova resposta."
                }
              />
            ) : (
              <ul className="divide-y divide-line/70">
                {filtered.map((reply) => {
                  const confirming = confirmingId === reply.id;
                  return (
                    <li
                      key={reply.id}
                      className={cn("group px-2.5 py-2", confirming && "bg-danger-soft/50")}
                    >
                      {confirming ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="min-w-0 flex-1 text-[12px] text-ink">
                            Excluir <span className="font-mono font-semibold">/{reply.shortcut}</span>?
                          </p>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy}
                            onClick={() => void remove(reply)}
                            className="h-7 px-2 text-[11.5px]"
                          >
                            Excluir
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirmingId(null)}
                            className="h-7 px-2 text-[11.5px]"
                          >
                            Cancelar
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="rounded-md bg-raised px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted ring-1 ring-inset ring-line">
                              /{reply.shortcut}
                            </span>
                            <span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                              <IconButton
                                label={`Editar /${reply.shortcut}`}
                                onClick={() => startEdit(reply)}
                                className="h-7 w-7"
                              >
                                <PencilIcon className="h-3.5 w-3.5" />
                              </IconButton>
                              <IconButton
                                label={`Excluir /${reply.shortcut}`}
                                onClick={() => setConfirmingId(reply.id)}
                                className="h-7 w-7 text-ink-subtle hover:text-danger"
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </IconButton>
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-ink-muted">
                            {reply.content}
                          </p>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <p className="mt-2 text-[11px] text-ink-faint">
            As sugestões aparecem no compositor apenas quando você digita <span className="font-mono">/</span> no
            início de uma palavra.
          </p>
        </div>

        <form id="quick-reply-form" onSubmit={save} className="space-y-3">
          <p className="eyebrow">{editingId ? "Editar resposta" : "Nova resposta"}</p>
          <Field label="Atalho" htmlFor="quick-reply-shortcut" hint="Digite sem a barra. Ex.: saudacao">
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[13px] text-ink-faint">
                /
              </span>
              <TextInput
                id="quick-reply-shortcut"
                value={shortcut}
                maxLength={40}
                className="pl-6 font-mono text-[13px]"
                onChange={(event) => setShortcut(event.target.value.replace(/[^\w.-]/g, ""))}
                placeholder="saudacao"
                autoFocus
              />
            </div>
          </Field>
          <Field
            label="Conteúdo"
            htmlFor="quick-reply-content"
            hint={`${content.length}/2000 caracteres`}
            error={error}
          >
            <TextArea
              id="quick-reply-content"
              value={content}
              maxLength={2000}
              rows={6}
              onChange={(event) => setContent(event.target.value)}
              placeholder="Olá! Tudo bem? Como posso ajudar?"
              className="text-[13px]"
            />
          </Field>
        </form>
      </div>
    </Modal>
  );
}
