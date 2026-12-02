"use client";

import { useState } from "react";
import type { ConversationTag, TagColor } from "@/lib/types";
import { TAG_COLORS } from "@/lib/types";
import { tagColorClass, validateTagName } from "@/lib/tags";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { TagChip } from "./tag-chips";

interface TagManagerProps {
  open: boolean;
  organizationId: string | null;
  tags: ConversationTag[];
  onClose: () => void;
  onChanged: () => void;
}

const COLOR_LABELS: Record<TagColor, string> = {
  slate: "Cinza",
  brand: "Azul",
  emerald: "Verde",
  amber: "Âmbar",
  rose: "Rosa",
  violet: "Violeta",
};

export function TagManager({ open, organizationId, tags, onClose, onChanged }: TagManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("brand");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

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
        : await supabase
            .from("conversation_tags")
            .insert({ ...payload, organization_id: organizationId });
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
    if (!window.confirm(`Excluir a etiqueta "${tag.name}"? Ela será removida das conversas.`)) return;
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
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="tag-manager-title">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="tag-manager-title" className="text-lg font-semibold text-slate-900">Etiquetas</h2>
            <p className="mt-1 text-sm text-slate-500">Crie, edite e exclua etiquetas da sua organização.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">✕</button>
        </div>

        <div className="mt-4 max-h-48 overflow-y-auto rounded-xl border border-slate-200">
          {tags.length === 0 ? (
            <p className="px-3 py-4 text-sm text-slate-500">Nenhuma etiqueta criada ainda.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {tags.map((tag) => (
                <li key={tag.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <TagChip tag={tag} />
                  <span className="flex items-center gap-1">
                    <button type="button" onClick={() => startEdit(tag)} className="rounded px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">Editar</button>
                    <button type="button" onClick={() => void remove(tag)} disabled={busy} className="rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50">Excluir</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={save} className="mt-4 space-y-3">
          <div>
            <label htmlFor="tag-name" className="block text-sm font-medium text-slate-700">Nome</label>
            <input
              id="tag-name"
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              placeholder="Ex.: VIP, Orçamento, Pós-venda"
            />
          </div>
          <div>
            <label htmlFor="tag-color" className="block text-sm font-medium text-slate-700">Cor</label>
            <div className="mt-1 flex flex-wrap gap-2" id="tag-color">
              {TAG_COLORS.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setColor(option)}
                  aria-pressed={color === option}
                  className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ${tagColorClass(option)} ${color === option ? "outline outline-2 outline-offset-1 outline-slate-400" : ""}`}
                >
                  {COLOR_LABELS[option]}
                </button>
              ))}
            </div>
          </div>
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{editingId ? "Salvar alterações" : "Criar etiqueta"}</Button>
            {editingId && <Button type="button" variant="ghost" onClick={resetForm}>Cancelar edição</Button>}
          </div>
        </form>
      </div>
    </div>
  );
}
