"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/overlay";
import { TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";

interface ConnectionResetControlProps {
  connection: ConnectionOverview;
  onReset: () => void;
}

/**
 * Recuperação explícita de uma sessão Baileys registrada mas que não consegue
 * reconectar. Exige confirmação digitando o telefone e chama o reset apenas
 * para o UUID desta conexão; o backend apaga somente o authDir isolado dela.
 */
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
        className="h-8"
        disabled={busy}
        onClick={() => { setOpen(true); setError(null); }}
      >
        Redefinir sessão
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="Redefinir sessão WhatsApp"
        description="Esta ação apaga as credenciais locais e encerra a sessão somente deste número. Conversas e mensagens ficam preservadas; outras conexões não são alteradas."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={close} disabled={busy}>Cancelar</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void reset()}
              disabled={busy || confirmation.trim() !== connection.phone_number}
            >
              {busy ? "Redefinindo…" : "Confirmar redefinição"}
            </Button>
          </>
        }
      >
        <p className="text-[12px] leading-5 text-ink-muted">
          Para confirmar que selecionou o número correto, digite exatamente:
        </p>
        <p className="mt-1 font-mono text-[13px] font-semibold text-ink">{connection.phone_number}</p>
        <TextInput
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder="+5547999999999"
          autoComplete="off"
          className="mt-3 font-mono"
          aria-label="Confirme o telefone exato para redefinir a sessão"
        />
        {error && <Alert tone="danger" className="mt-3">{error}</Alert>}
      </Modal>
    </>
  );
}
