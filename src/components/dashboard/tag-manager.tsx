"use client";

import { useMemo, useState } from "react";
import type { ConversationTag, TagColor } from "@/lib/types";
import { TAG_COLORS } from "@/lib/types";
import { tagColorClass, validateTagName } from "@/lib/tags";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/button";
import { Field, TextInput } from "@/components/ui/inputs";
import { Modal } from "@/components/ui/overlay";
import { Spinner } from "@/components/ui/feedback";
import { PencilIcon, PlusIcon, TagIcon, TrashIcon } from "@/components/ui/icons";
import { TagChip } from "./tag-chips";

interface TagManagerProps {
  open: boolean;
  organizationId: string | null;
  tags: ConversationTag[];
  onClose: () => void;
  onChanged: () => void;
}

const COLOR_LABELS: Record<TagColor, string> = {
  slate: "Neutro",
  brand: "Verde",
  emerald: "Sucesso",
  amber: "Atenção",
  rose: "Crítico",
  violet: "Violeta",
};

export function TagManager({ open, organizationId, tags, onClose, onChanged }: TagManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("brand");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const editing = useMemo(() => tags.find((tag) => tag.id === editingId) ?? null, [tags, editingId]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setColor("brand");
    setError(null);
  };

  const startEdit = (tag: ConversationTag) => {
    setEditingId(tag.id);
    setName(tag.name);
    setColor(tag.color);
    setError(null);
    setConfirmingId(null);
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateTagName(name);
    if (!validation.ok) {
      setError(validation.error ?? "Nome inválido.");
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
      const payload = { name: name.trim(), color, updated_at: new Date().toISOString() };
      const { error: writeError } = editingId
        ? await supabase
            .from("conversation_tags")
            .update(payload)
            .eq("id", editingId)
            .eq("organization_id", organizationId)
        : await supabase.from("conversation_tags").insert({ ...payload, organization_id: organizationId });
      if (writeError) {
        setError(
          writeError.code === "23505"
            ? "Já existe uma etiqueta com esse nome."
            : "Não foi possível salvar a etiqueta.",
        );
        return;
      }
      resetForm();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (tag: ConversationTag) => {
    if (!organizationId) return;
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      const { error: deleteError } = await supabase
        .from("conversation_tags")
        .delete()
        .eq("id", tag.id)
        .eq("organization_id", organizationId);
      if (deleteError) {
        setError("Não foi possível excluir a etiqueta.");
        return;
      }
      if (editingId === tag.id) resetForm();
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
      title="Etiquetas"
      description="Organize as conversas com etiquetas da sua organização. A cor escolhida é mantida em todas as telas."
      icon={<TagIcon className="h-4 w-4" />}
      size="lg"
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-ink-subtle">
            {tags.length} {tags.length === 1 ? "etiqueta" : "etiquetas"}
          </span>
          {editingId && (
            <Button variant="ghost" size="sm" onClick={resetForm}>
              Cancelar edição
            </Button>
          )}
          <Button
            type="submit"
            form="tag-form"
            size="sm"
            disabled={busy}
            className="min-w-32"
          >
            {busy ? <Spinner className="h-3.5 w-3.5" /> : <PlusIcon className="h-3.5 w-3.5" />}
            {editingId ? "Salvar alterações" : "Criar etiqueta"}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[1fr_1fr]">
        {/* Lista */}
        <div className="min-w-0">
          <p className="eyebrow mb-2">Suas etiquetas</p>
          {tags.length === 0 ? (
            <div className="rounded-card border border-dashed border-line px-3 py-8 text-center">
              <p className="text-[13px] font-medium text-ink">Nenhuma etiqueta criada</p>
              <p className="mt-1 text-[11.5px] text-ink-subtle">
                Use o formulário para criar a primeira.
              </p>
            </div>
          ) : (
            <ul className="max-h-64 divide-y divide-line/70 overflow-y-auto rounded-card border border-line">
              {tags.map((tag) => {
                const confirming = confirmingId === tag.id;
                return (
                  <li key={tag.id} className={cn("px-2.5 py-2", confirming && "bg-danger-soft/50")}>
                    {confirming ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 flex-1 text-[12px] text-ink">
                          Excluir <strong className="font-semibold">{tag.name}</strong>? Ela sai das conversas
                          vinculadas.
                        </p>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => void remove(tag)}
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
                      <div className="flex items-center gap-2">
                        <TagChip tag={tag} />
                        <span className="ml-auto flex items-center gap-0.5">
                          <IconButton
                            label={`Editar ${tag.name}`}
                            onClick={() => startEdit(tag)}
                            className="h-7 w-7"
                          >
                            <PencilIcon className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            label={`Excluir ${tag.name}`}
                            onClick={() => setConfirmingId(tag.id)}
                            className="h-7 w-7 text-ink-subtle hover:text-danger"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </IconButton>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Formulário */}
        <form id="tag-form" onSubmit={save} className="space-y-3">
          <p className="eyebrow">{editing ? "Editar etiqueta" : "Nova etiqueta"}</p>
          <Field
            label="Nome"
            htmlFor="tag-name"
            hint="Até 40 caracteres. Use nomes curtos e objetivos."
            error={error}
          >
            <TextInput
              id="tag-name"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ex.: VIP, Orçamento, Pós-venda"
              autoFocus
            />
          </Field>

          <div>
            <p className="mb-1.5 text-[13px] font-medium text-ink">Cor</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cor da etiqueta">
              {TAG_COLORS.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setColor(option)}
                  aria-pressed={color === option}
                  title={COLOR_LABELS[option]}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium ring-1 ring-inset transition-transform hover:-translate-y-px",
                    tagColorClass(option),
                    color === option && "ring-2 ring-accent/50 ring-offset-1",
                  )}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
                  {COLOR_LABELS[option]}
                </button>
              ))}
            </div>
          </div>

          {editing && (
            <p className="rounded-card bg-raised px-3 py-2 text-[11.5px] leading-5 text-ink-muted">
              Alterar o nome ou a cor atualiza todas as conversas que usam esta etiqueta.
            </p>
          )}
        </form>
      </div>
    </Modal>
  );
}
