"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { Alert } from "@/components/ui/feedback";
import { DropdownMenu } from "@/components/ui/menu";
import { TrashIcon } from "@/components/ui/icons";
import { ConnectionPurgeDialog } from "./connection-purge-dialog";

interface ConnectionDeleteControlProps {
  connection: ConnectionOverview;
  onDeleted: () => void;
}

/**
 * Isola ações avançadas/destrutivas dentro do menu "⋯" com confirmação simples,
 * sem exigir digitação burocrática do telefone completo.
 */
export function ConnectionDeleteControl({
  connection,
  onDeleted,
}: ConnectionDeleteControlProps) {
  const [open, setOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/delete`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedPhone: connection.phone_number }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Não foi possível excluir o cadastro.");
      setOpen(false);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao excluir o cadastro.");
    } finally {
      setBusy(false);
    }
  };

  const deleting = Boolean(connection.deletion_requested_at);
  const connectionLabel = connection.display_name
    ? `${connection.display_name} · ${prettyPhone(connection.phone_number)}`
    : prettyPhone(connection.phone_number);
  const menuItems = [
    {
      label: "Excluir conexão",
      icon: <TrashIcon />,
      tone: "danger" as const,
      disabled: deleting,
      onSelect: () => {
        setOpen(true);
        setError(null);
      },
    },
    {
      label: deleting ? "Retomar exclusão permanente" : "Excluir permanentemente",
      icon: <TrashIcon />,
      tone: "danger" as const,
      onSelect: () => setPurgeOpen(true),
    },
  ];

  return (
    <>
      <DropdownMenu
        label={`Mais ações para ${connectionLabel}`}
        items={menuItems}
      />

      <Dialog
        className="wa-workspace"
        open={open}
        onClose={close}
        disableOverlayClose
        icon={<TrashIcon />}
        iconTone="danger"
        title="Excluir conexão"
        description="Remove apenas cadastros sem sessão ativa e sem conversas vinculadas. O histórico permanece protegido."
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
              disabled={busy}
            >
              {busy ? "Excluindo…" : "Excluir conexão"}
            </Button>
          </>
        }
      >
        <p className="text-aux leading-5 text-ink-2">
          Deseja remover o cadastro do número{" "}
          <span className="whitespace-nowrap font-semibold text-ink">
            {connection.display_name ? `${connection.display_name} · ` : ""}
            <span className="tabular-nums">{prettyPhone(connection.phone_number)}</span>
          </span>
          ?
        </p>
        {error && (
          <Alert tone="danger" className="mt-3">
            {error}
          </Alert>
        )}
      </Dialog>

      <ConnectionPurgeDialog
        connection={connection}
        open={purgeOpen}
        onClose={() => setPurgeOpen(false)}
        onPurged={onDeleted}
        onChanged={onDeleted}
      />
    </>
  );
}
