"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/overlay";
import { TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";

interface ConnectionDeleteControlProps {
  connection: ConnectionOverview;
  onDeleted: () => void;
}

export function ConnectionDeleteControl({ connection, onDeleted }: ConnectionDeleteControlProps) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setConfirmation("");
    setError(null);
  };

  const remove = async () => {
    if (confirmation.trim() !== connection.phone_number || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/delete`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedPhone: confirmation.trim() }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível excluir o cadastro.");
      setOpen(false);
      setConfirmation("");
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao excluir o cadastro.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="danger" className="h-8" onClick={() => { setOpen(true); setError(null); }}>
        Excluir cadastro
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="Excluir cadastro do número"
        description="Esta operação remove somente um cadastro sem sessão e sem conversas. O histórico e as credenciais existentes são preservados."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={close} disabled={busy}>Cancelar</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void remove()}
              disabled={busy || confirmation.trim() !== connection.phone_number}
            >
              {busy ? "Verificando…" : "Excluir cadastro"}
            </Button>
          </>
        }
      >
        <p className="text-[12px] leading-5 text-ink-muted">Para evitar excluir o número errado, digite exatamente:</p>
        <p className="mt-1 font-mono text-[13px] font-semibold text-ink">{connection.phone_number}</p>
        <TextInput
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder="+5547999999999"
          autoComplete="off"
          className="mt-3 font-mono"
          aria-label="Confirme o telefone exato"
        />
        {error && <Alert tone="danger" className="mt-3">{error}</Alert>}
      </Modal>
    </>
  );
}
