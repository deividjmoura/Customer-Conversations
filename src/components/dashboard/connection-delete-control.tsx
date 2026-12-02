"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import { DropdownMenu } from "@/components/ui/menu";
import { TrashIcon } from "@/components/ui/icons";

interface ConnectionDeleteControlProps {
  connection: ConnectionOverview;
  onDeleted: () => void;
}

/**
 * Isola a ação destrutiva de exclusão de conexão dentro do menu "⋯" com
 * confirmação em segunda etapa (foco inicial em "Cancelar", não fecha por clique fora).
 */
export function ConnectionDeleteControl({
  connection,
  onDeleted,
}: ConnectionDeleteControlProps) {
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
      const body = (await response.json().catch(() => ({}))) as { error?: string };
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
      <DropdownMenu
        label={`Mais ações para ${prettyPhone(connection.phone_number)}`}
        items={[
          {
            label: "Excluir conexão",
            icon: <TrashIcon />,
            tone: "danger",
            onSelect: () => {
              setOpen(true);
              setError(null);
            },
          },
        ]}
      />

      <Dialog
        open={open}
        onClose={close}
        disableOverlayClose
        icon={<TrashIcon />}
        iconTone="danger"
        title="Excluir conexão"
        description="Esta operação remove somente um cadastro sem sessão ativa e sem conversas vinculadas. O histórico e as credenciais existentes permanecem protegidos."
        size="confirm"
        footer={
          <>
            <Button
              data-dialog-cancel="true"
              variant="secondary"
              onClick={close}
              disabled={busy}
            >
              Cancelar
            </Button>
            <Button
              variant="danger-solid"
              loading={busy}
              onClick={() => void remove()}
              disabled={busy || confirmation.trim() !== connection.phone_number}
            >
              {busy ? "Verificando…" : "Excluir conexão"}
            </Button>
          </>
        }
      >
        <p className="text-aux leading-5 text-ink-2">
          Para confirmar o número exato, digite{" "}
          <span className="whitespace-nowrap font-mono font-semibold text-ink">
            {connection.phone_number}
          </span>
          :
        </p>
        <TextInput
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder={connection.phone_number}
          autoComplete="off"
          className="mt-3 font-mono tabular-nums"
          aria-label="Confirme o telefone exato"
        />
        {error && (
          <Alert tone="danger" className="mt-3">
            {error}
          </Alert>
        )}
      </Dialog>
    </>
  );
}
