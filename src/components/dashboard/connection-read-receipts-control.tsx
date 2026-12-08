"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ReadReceiptsControlProps {
  connection: ConnectionOverview;
  onChanged: () => void;
}

/**
 * Controle de envio de confirmações de leitura ao WhatsApp por conexão.
 * Opcional e desligado por padrão: a leitura interna do painel funciona
 * independentemente, e nada é enviado enquanto a opção estiver desligada.
 */
export function ConnectionReadReceiptsControl({
  connection,
  onChanged,
}: ReadReceiptsControlProps) {
  const enabled = connection.send_read_receipts === true;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = Boolean(connection.deletion_requested_at) || pending;

  const toggle = async (next: boolean) => {
    if (locked) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/read-receipts`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? "Não foi possível alterar a configuração.");
        return;
      }
      onChanged();
    } catch {
      setError("Falha de rede ao alterar a configuração.");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-row flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`Confirmações de leitura ${enabled ? "ativadas" : "desativadas"} para ${connection.phone_number}`}
        title="Enviar confirmações de leitura ao WhatsApp quando mensagens são lidas no painel"
        disabled={locked}
        onClick={() => void toggle(!enabled)}
        className={cn(
          "inline-flex h-6 w-11 items-center rounded-full border transition-colors",
          enabled ? "border-primary bg-primary" : "border-line bg-surface-2",
          locked ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        )}
      >
        <span
          className={cn(
            "inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform",
            enabled ? "translate-x-[22px]" : "translate-x-0.5",
          )}
        />
      </button>
      {error && <span role="alert" className="text-caption text-danger">{error}</span>}
      <span className="text-caption text-ink-3" title="Envia a confirmação de leitura (receipt) ao WhatsApp quando uma conversa é aberta no painel. Desligado por padrão.">
        {enabled ? "Receb. leitura: sim" : "Receb. leitura: não"}
      </span>
    </div>
  );
}
