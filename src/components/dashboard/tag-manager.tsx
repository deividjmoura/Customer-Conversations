"use client";

import { useMemo, useRef, useState } from "react";
import type { ConversationTag, TagColor } from "@/lib/types";
import { TAG_COLORS } from "@/lib/types";
import { validateTagName } from "@/lib/tags";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/components/ui/button";
import { Field, SearchInput, TextInput } from "@/components/ui/inputs";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { EmptyState } from "@/components/ui/feedback";
import { List, ListItem, ListRowActions } from "@/components/ui/list";
import { CheckIcon, PencilIcon, PlusIcon, TagIcon, TrashIcon } from "@/components/ui/icons";
import { LAGOM_TAG_DOT, TagChip } from "./tag-chips";

interface TagManagerProps {
  open: boolean;
  organizationId: string | null;
  tags: ConversationTag[];
  onClose: () => void;
  onChanged: () => void;
}

const COLOR_LABELS: Record<TagColor, string> = {
  slate: "Neutro",
  brand: "Marca",
  emerald: "Sucesso",
  amber: "Atenção",
  rose: "Urgente",
  violet: "Destaque",
};

function ColorRadioGroup({
  value,
  onChange,
  label = "Cor da etiqueta",
}: {
  value: TagColor;
  onChange: (color: TagColor) => void;
  label?: string;
}) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const nextIdx = (index + delta + TAG_COLORS.length) % TAG_COLORS.length;
    const nextColor = TAG_COLORS[nextIdx];
    onChange(nextColor);
    buttonRefs.current[nextIdx]?.focus({ preventScroll: true });
  };

  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-2">
      {TAG_COLORS.map((option, index) => {
        const checked = value === option;
        return (
          <button
            key={option}
            ref={(node) => {
              buttonRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={COLOR_LABELS[option]}
            title={COLOR_LABELS[option]}
            tabIndex={checked ? 0 : -1}
            onClick={() => onChange(option)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative flex h-7 w-7 items-center justify-center rounded-full transition-transform duration-150 ease-emphasized hover:scale-105",
              LAGOM_TAG_DOT[option],
              checked && "ring-2 ring-ink ring-offset-2 ring-offset-surface",
            )}
          >
            {checked && <CheckIcon className="h-3.5 w-3.5 text-on-primary" />}
          </button>
        );
      })}
    </div>
  );
}

export function TagManager({
  open,
  organizationId,
  tags,
  onClose,
  onChanged,
}: TagManagerProps) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("brand");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Edição em linha na lista direita
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState<TagColor>("brand");
  const [editError, setEditError] = useState<string | null>(null);

  // Busca quando > 6 etiquetas + confirmação de exclusão
  const [search, setSearch] = useState("");
  const [deletingTag, setDeletingTag] = useState<ConversationTag | null>(null);

  const filteredTags = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter((tag) => tag.name.toLowerCase().includes(q));
  }, [tags, search]);

  const previewTag: ConversationTag = useMemo(
    () => ({
      id: "preview",
      organization_id: organizationId ?? "",
      name: name.trim() || "Exemplo",
      color,
      created_at: "",
      updated_at: "",
    }),
    [name, color, organizationId],
  );

  const createTag = async (event: React.FormEvent<HTMLFormElement>) => {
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
      const payload = {
        name: name.trim(),
        color,
        organization_id: organizationId,
        updated_at: new Date().toISOString(),
      };
      const { error: writeError } = await supabase.from("conversation_tags").insert(payload);
      if (writeError) {
        setError(
          writeError.code === "23505"
            ? "Já existe uma etiqueta com esse nome."
            : "Não foi possível salvar a etiqueta.",
        );
        return;
      }
      setName("");
      setColor("brand");
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (tag: ConversationTag) => {
    setEditingId(tag.id);
    setEditName(tag.name);
    setEditColor(tag.color);
    setEditError(null);
  };

  const saveEdit = async (tagId: string) => {
    const validation = validateTagName(editName);
    if (!validation.ok) {
      setEditError(validation.error ?? "Nome inválido.");
      return;
    }
    if (!organizationId) return;
    const supabase = createClient();
    if (!supabase) return;
    setBusy(true);
    setEditError(null);
    try {
      const { error: writeError } = await supabase
        .from("conversation_tags")
        .update({
          name: editName.trim(),
          color: editColor,
          updated_at: new Date().toISOString(),
        })
        .eq("id", tagId)
        .eq("organization_id", organizationId);
      if (writeError) {
        setEditError(
          writeError.code === "23505"
            ? "Já existe uma etiqueta com esse nome."
            : "Não foi possível salvar a etiqueta.",
        );
        return;
      }
      setEditingId(null);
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
      if (editingId === tag.id) setEditingId(null);
      setDeletingTag(null);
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
        title="Etiquetas"
        description="Organize as conversas com etiquetas padronizadas. A cor escolhida aparece igual em todas as telas."
        icon={<TagIcon />}
        size="tags"
        footer={
          <>
            <span className="mr-auto text-aux tabular-nums text-ink-3">
              {tags.length} {tags.length === 1 ? "etiqueta cadastrada" : "etiquetas cadastradas"}
            </span>
            <Button variant="secondary" onClick={onClose}>
              Fechar
            </Button>
          </>
        }
      >
        <div className="grid gap-6 md:grid-cols-[280px_minmax(0,1fr)]">
          {/* Coluna esquerda (280px): formulário de criação com pré-visualização ao vivo */}
          <form
            id="tag-create-form"
            onSubmit={createTag}
            className="flex flex-col gap-4 rounded-lg border border-line bg-surface-2 p-4"
          >
            <h3 className="text-body font-semibold text-ink">Nova etiqueta</h3>

            <Field
              label="Nome"
              htmlFor="tag-name"
              count={name.length}
              maxCount={40}
              error={error}
            >
              <TextInput
                id="tag-name"
                value={name}
                maxLength={40}
                aria-invalid={Boolean(error)}
                onChange={(event) => {
                  setName(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Ex.: VIP, Orçamento, Pós-venda"
              />
            </Field>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-body font-semibold text-ink">Cor</span>
                <span className="text-caption text-ink-3">{COLOR_LABELS[color]}</span>
              </div>
              <ColorRadioGroup value={color} onChange={setColor} />
            </div>

            <div className="rounded-md border border-line bg-surface px-3 py-2.5">
              <p className="mb-1.5 text-caption text-ink-3">Pré-visualização</p>
              <TagChip tag={previewTag} />
            </div>

            <Button
              type="submit"
              variant="primary"
              loading={busy && !editingId && !deletingTag}
              disabled={busy}
              className="w-full"
            >
              <PlusIcon className="h-4 w-4" />
              Criar etiqueta
            </Button>
          </form>

          {/* Coluna direita: busca (quando > 6) + lista unificada de 48px */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-body font-semibold text-ink">Etiquetas criadas</h3>
              {tags.length > 6 && (
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Filtrar etiquetas"
                  label="Filtrar etiquetas"
                  className="w-48"
                />
              )}
            </div>

            {filteredTags.length === 0 ? (
              <div className="rounded-lg border border-dashed border-line bg-surface-2">
                <EmptyState
                  compact
                  icon={<TagIcon />}
                  title={tags.length === 0 ? "Nenhuma etiqueta criada" : "Nada encontrado"}
                  description={
                    tags.length === 0
                      ? "Use o formulário ao lado para criar a primeira etiqueta."
                      : "Tente outro termo na busca."
                  }
                />
              </div>
            ) : (
              <List className="max-h-[340px] overflow-y-auto" aria-label="Etiquetas criadas">
                {filteredTags.map((tag) => {
                  const isEditing = editingId === tag.id;
                  return (
                    <ListItem key={tag.id} className="min-h-12 py-2.5">
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <TextInput
                              value={editName}
                              maxLength={40}
                              aria-invalid={Boolean(editError)}
                              onChange={(event) => setEditName(event.target.value)}
                              aria-label="Editar nome da etiqueta"
                              className="h-9 flex-1"
                            />
                            <span className="text-caption tabular-nums text-ink-3">
                              {editName.length}/40
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <ColorRadioGroup
                              value={editColor}
                              onChange={setEditColor}
                              label={`Cor de ${tag.name}`}
                            />
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setEditingId(null)}
                              >
                                Cancelar
                              </Button>
                              <Button
                                size="sm"
                                variant="primary"
                                loading={busy}
                                onClick={() => void saveEdit(tag.id)}
                              >
                                Salvar
                              </Button>
                            </div>
                          </div>
                          {editError && (
                            <p role="alert" className="text-caption font-medium text-danger">
                              {editError}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="flex min-h-7 items-center justify-between gap-3">
                          <TagChip tag={tag} />
                          <ListRowActions>
                            <IconButton
                              label={`Editar ${tag.name}`}
                              size="icon-sm"
                              onClick={() => startEdit(tag)}
                            >
                              <PencilIcon className="h-4 w-4" />
                            </IconButton>
                            <IconButton
                              label={`Excluir ${tag.name}`}
                              size="icon-sm"
                              onClick={() => setDeletingTag(tag)}
                              className="hover:text-danger"
                            >
                              <TrashIcon className="h-4 w-4" />
                            </IconButton>
                          </ListRowActions>
                        </div>
                      )}
                    </ListItem>
                  );
                })}
              </List>
            )}
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingTag)}
        onCancel={() => setDeletingTag(null)}
        onConfirm={() => {
          if (deletingTag) void remove(deletingTag);
        }}
        title="Excluir etiqueta"
        description={
          deletingTag
            ? `Tem certeza que deseja excluir a etiqueta “${deletingTag.name}”? Ela será removida das conversas vinculadas.`
            : ""
        }
        confirmLabel="Excluir etiqueta"
        busy={busy}
        tone="danger"
      />
    </>
  );
}
