"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { copyTextWithFallback } from "@/lib/copy-text";

type Preflight = {
  organizationName: string;
  organizationSlug: string;
  members: number;
  connections: number;
  conversations: number;
  messages: number;
  storageObjects: number;
  blockers: string[];
  deletionRequestedAt?: string | null;
};

type Props = { open: boolean; onClose: () => void; onDeleted: () => void };

function count(value: unknown) {
  return typeof value === "number" ? value.toLocaleString("pt-BR") : "—";
}

export function OrganizationDeleteDialog({ open, onClose, onDeleted }: Props) {
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typedSlug, setTypedSlug] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailure(null);
    try {
      const response = await fetch("/api/account/delete", { cache: "no-store" });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Não foi possível carregar a prévia.");
      setPreflight({
        organizationName: String(body.organizationName ?? ""),
        organizationSlug: String(body.organizationSlug ?? ""),
        members: Number(body.members ?? 0),
        connections: Number(body.connections ?? 0),
        conversations: Number(body.conversations ?? 0),
        messages: Number(body.messages ?? 0),
        storageObjects: Number(body.storageObjects ?? 0),
        blockers: Array.isArray(body.blockers) ? body.blockers.filter((item): item is string => typeof item === "string") : [],
        deletionRequestedAt: typeof body.deletionRequestedAt === "string" ? body.deletionRequestedAt : null,
      });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Não foi possível carregar a prévia.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setTypedSlug("");
    setAcknowledged(false);
    setPreflight(null);
    void load();
  }, [open, load]);

  const close = () => { if (!busy) onClose(); };
  const blocked = preflight?.blockers.some((code) => ["cross_tenant_conversations", "cross_tenant_media_reference", "cross_tenant_message_reference", "cross_tenant_related_record"].includes(code)) === true;
  const canDelete = Boolean(preflight?.organizationSlug)
    && typedSlug.trim() === preflight?.organizationSlug
    && acknowledged && !busy && !loading && !blocked;

  const remove = async () => {
    if (!canDelete || !preflight) return;
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedSlug: typedSlug.trim(), acknowledgeIrreversible: true }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok && body.complete === true) {
        onDeleted();
        return;
      }
      setFailure(typeof body.error === "string" ? body.error : "A exclusão ainda não foi concluída. Você pode tentar novamente.");
      if (body.complete === false) {
        // Mantém a confirmação e a tela abertas para permitir retomar a limpeza.
        setAcknowledged(true);
      }
    } catch {
      setFailure("Falha de rede. A operação pode ter começado; tente novamente para retomar com segurança.");
    } finally {
      setBusy(false);
    }
  };

  const copyOrganizationIdentifier = async () => {
    if (!preflight?.organizationSlug) return;
    const copied = await copyTextWithFallback(preflight.organizationSlug);
    setCopyFeedback(copied ? "Identificação copiada." : "Não foi possível copiar a identificação.");
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      disableOverlayClose
      className="wa-workspace"
      icon={<TrashIcon />}
      iconTone="danger"
      title="Excluir organização e conta"
      description="A exclusão é definitiva e remove todos os dados e todos os acessos desta organização."
      size="confirm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={close} disabled={busy}>Cancelar</Button>
          <Button variant="danger-solid" size="sm" loading={busy} disabled={!canDelete} onClick={() => void remove()}>
            {busy ? "Excluindo…" : "Excluir tudo permanentemente"}
          </Button>
        </>
      }
    >
      {loading && <p className="text-sm text-ink-3">Verificando a organização e os dados vinculados…</p>}
      {failure && <Alert tone="danger">{failure}</Alert>}
      {preflight && (
        <>
          <div className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm leading-5 text-ink-2">
            <p className="font-semibold text-danger">Atenção: não será possível recuperar os dados.</p>
            <p className="mt-1">Serão removidos a organização <strong>{preflight.organizationName}</strong>, todos os números WhatsApp, sessões, conversas, mensagens, arquivos, configurações e contas dos membros.</p>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <div><dt className="text-ink-3">Membros</dt><dd className="font-semibold text-ink">{count(preflight.members)}</dd></div>
            <div><dt className="text-ink-3">Números WhatsApp</dt><dd className="font-semibold text-ink">{count(preflight.connections)}</dd></div>
            <div><dt className="text-ink-3">Conversas</dt><dd className="font-semibold text-ink">{count(preflight.conversations)}</dd></div>
            <div><dt className="text-ink-3">Mensagens</dt><dd className="font-semibold text-ink">{count(preflight.messages)}</dd></div>
            <div className="col-span-2"><dt className="text-ink-3">Arquivos de mídia</dt><dd className="font-semibold text-ink">{count(preflight.storageObjects)}</dd></div>
          </dl>
          {blocked && <Alert tone="danger" className="mt-3">A exclusão está bloqueada porque há dados vinculados a outra organização. Nenhum dado será apagado.</Alert>}
          {preflight.deletionRequestedAt && <Alert tone="warning" className="mt-3">Uma exclusão já foi iniciada. Você pode confirmar novamente para retomar as etapas pendentes.</Alert>}
          <div className="mt-4 space-y-1.5 text-sm text-ink-2">
            <span className="block">Digite exatamente o identificador da organização para confirmar:</span>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="min-w-0 break-all font-mono text-ink">{preflight.organizationSlug}</strong>
              <Button size="sm" variant="secondary" onClick={() => void copyOrganizationIdentifier()}>
                <CopyIcon className="h-3.5 w-3.5" />
                Copiar identificação
              </Button>
            </div>
            {copyFeedback && <span role="status" className="block text-caption text-ink-3">{copyFeedback}</span>}
            <input
              value={typedSlug}
              onChange={(event) => { setTypedSlug(event.target.value); setFailure(null); }}
              autoComplete="off"
              spellCheck={false}
              className="h-11 w-full rounded-md border border-line bg-surface px-3 font-mono text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label="Digite o identificador da organização"
            />
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm leading-5 text-ink">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
              disabled={busy || blocked}
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            <span>Confirmo que quero apagar definitivamente a organização inteira, todos os números, conversas, arquivos e cadastros de todos os membros.</span>
          </label>
        </>
      )}
    </Dialog>
  );
}
