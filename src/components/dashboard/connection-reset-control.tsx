"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";

interface ConnectionResetControlProps {
  connection: ConnectionOverview;
  onReset: () => void;
}

/** Recuperação explícita, confirmada e limitada ao UUID desta conexão. */
export function ConnectionResetControl({ connection, onReset }: ConnectionResetControlProps) {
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

  const reset = async () => {
    if (confirmation.trim() !== connection.phone_number || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/reset`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível redefinir a sessão.");
      setOpen(false);
      setConfirmation("");
      onReset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao redefinir a sessão.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="sm"
        variant="danger"
        disabled={busy || connection.service_connected === true || Boolean(connection.deletion_requested_at)}
        onClick={() => { setOpen(true); setError(null); }}
      >
        {connection.service_connected === true ? "Desconecte para redefinir" : "Redefinir sessão"}
      </Button>
      <Dialog
        className="wa-workspace"
        open={open}
        onClose={close}
        title="Redefinir sessão WhatsApp"
        description={`Esta ação apaga as credenciais locais e encerra a sessão somente de ${connection.display_name ? `${connection.display_name} · ` : ""}${prettyPhone(connection.phone_number)}. Conversas e mensagens ficam preservadas; outras conexões não são alteradas.`}
        size="confirm"
        disableOverlayClose
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={close} disabled={busy}>Cancelar</Button>
            <Button variant="danger-solid" size="sm" onClick={() => void reset()}
              disabled={busy || confirmation.trim() !== connection.phone_number}>
              {busy ? "Redefinindo…" : "Confirmar redefinição"}
            </Button>
          </>
        }
      >
        <p className="text-body leading-6 text-ink-2">
          Para confirmar que selecionou o número correto, digite exatamente:
        </p>
        <p className="mt-1 font-mono text-body font-semibold text-ink">
          {connection.display_name ? `${connection.display_name} · ` : ""}{connection.phone_number}
        </p>
        <TextInput
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder="+5547999999999"
          autoComplete="off"
          className="mt-3 font-mono"
          aria-label="Confirme o telefone exato para redefinir a sessão"
        />
        {error && <Alert tone="danger" className="mt-3">{error}</Alert>}
      </Dialog>
    </>
  );
}
