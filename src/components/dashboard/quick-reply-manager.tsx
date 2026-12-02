"use client";

import { useState } from "react";
import type { QuickReply } from "@/lib/types";
import { validateQuickReplyInput } from "@/lib/quick-replies";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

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

  if (!open) return null;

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
    if (!window.confirm(`Excluir a resposta rápida /${reply.shortcut}?`)) return;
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
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="quick-reply-manager-title">
      <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="quick-reply-manager-title" className="text-lg font-semibold text-slate-900">Respostas rápidas</h2>
            <p className="mt-1 text-sm text-slate-500">
              Digite <span className="font-mono">/</span> no campo de mensagem para inserir uma resposta. Inserir nunca envia.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">✕</button>
        </div>

        <div className="mt-4 max-h-56 overflow-y-auto rounded-xl border border-slate-200">
          {quickReplies.length === 0 ? (
            <p className="px-3 py-4 text-sm text-slate-500">Nenhuma resposta rápida cadastrada.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {quickReplies.map((reply) => (
                <li key={reply.id} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-xs font-semibold text-brand-700">/{reply.shortcut}</span>
                    <span className="flex items-center gap-1">
                      <button type="button" onClick={() => startEdit(reply)} className="rounded px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">Editar</button>
                      <button type="button" onClick={() => void remove(reply)} disabled={busy} className="rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50">Excluir</button>
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{reply.content}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={save} className="mt-4 space-y-3">
          <div>
            <label htmlFor="quick-reply-shortcut" className="block text-sm font-medium text-slate-700">Atalho</label>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-sm text-slate-400">/</span>
              <input
                id="quick-reply-shortcut"
                value={shortcut}
                maxLength={40}
                onChange={(event) => setShortcut(event.target.value.replace(/[^\w.-]/g, ""))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                placeholder="saudacao"
              />
            </div>
          </div>
          <div>
            <label htmlFor="quick-reply-content" className="block text-sm font-medium text-slate-700">Conteúdo</label>
            <textarea
              id="quick-reply-content"
              value={content}
              maxLength={2000}
              rows={3}
              onChange={(event) => setContent(event.target.value)}
              className="mt-1 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              placeholder="Olá! Tudo bem? Como posso ajudar?"
            />
          </div>
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{editingId ? "Salvar alterações" : "Criar resposta"}</Button>
            {editingId && <Button type="button" variant="ghost" onClick={reset}>Cancelar edição</Button>}
          </div>
        </form>
      </div>
    </div>
  );
}
