"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";

export function ConnectionRenameControl({
  connection,
  onRenamed,
}: {
  connection: ConnectionOverview;
  onRenamed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(connection.display_name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/rename`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: value }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "Não foi possível salvar o nome.");
        return;
      }
      setOpen(false);
      onRenamed();
    } catch {
      setError("Falha de rede ao salvar o nome da conexão.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy || Boolean(connection.deletion_requested_at)}
        onClick={() => {
          setValue(connection.display_name ?? "");
          setError(null);
          setOpen(true);
        }}
      >
        Renomear
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title="Nome da conexão"
        description={`Defina um identificador visual para ${connection.phone_number}. O telefone e o ID continuam sendo a identidade real da conexão.`}
        size="confirm"
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={close}>Cancelar</Button>
            <Button variant="primary" loading={busy} disabled={busy || value.trim().length > 80} onClick={() => void save()}>
              Salvar nome
            </Button>
          </>
        }
      >
        <label htmlFor={`connection-name-${connection.id}`} className="mb-1.5 block text-aux font-medium text-ink">
          Nome personalizado (opcional)
        </label>
        <input
          id={`connection-name-${connection.id}`}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          maxLength={80}
          autoComplete="off"
          placeholder="Ex.: Atendimento principal"
          className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-body text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          disabled={busy}
        />
        <p className="mt-1.5 text-caption text-ink-3">Até 80 caracteres. Deixe vazio para usar o telefone como identificação.</p>
        {error && <p role="alert" className="mt-3 text-aux text-danger">{error}</p>}
      </Dialog>
    </>
  );
}
