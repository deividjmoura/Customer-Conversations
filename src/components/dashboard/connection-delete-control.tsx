"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { Alert } from "@/components/ui/feedback";
import { DropdownMenu } from "@/components/ui/menu";
import { RefreshIcon, TrashIcon } from "@/components/ui/icons";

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
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };

  const resetSession = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await fetch(`/api/whatsapp/connections/${connection.id}/reset`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirm: false }),
      });
      onDeleted();
    } finally {
      setResetting(false);
    }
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

  const menuItems = [
    ...(connection.connection_status !== "connected"
      ? [
          {
            label: resetting ? "Redefinindo sessão…" : "Redefinir sessão",
            icon: <RefreshIcon />,
            onSelect: () => {
              void resetSession();
            },
          },
        ]
      : []),
    {
      label: "Excluir conexão",
      icon: <TrashIcon />,
      tone: "danger" as const,
      onSelect: () => {
        setOpen(true);
        setError(null);
      },
    },
  ];

  return (
    <>
      <DropdownMenu
        label={`Mais ações para ${prettyPhone(connection.phone_number)}`}
        items={menuItems}
      />

      <Dialog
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
          <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
            {prettyPhone(connection.phone_number)}
          </span>
          ?
        </p>
        {error && (
          <Alert tone="danger" className="mt-3">
            {error}
          </Alert>
        )}
      </Dialog>
    </>
  );
}
