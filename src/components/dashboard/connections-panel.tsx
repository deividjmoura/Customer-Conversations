"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { CONNECTION_STATUS_LABELS } from "@/lib/types";
import { cn, formatPhone } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface ConnectionsPanelProps {
  open: boolean;
  connections: ConnectionOverview[];
  serviceAvailable: boolean;
  onClose: () => void;
  onPair: (connection: ConnectionOverview) => void;
  onChanged: () => void;
}

const STATUS_VARIANT: Record<ConnectionOverview["connection_status"], "success" | "neutral" | "warning" | "danger"> = {
  connected: "success",
  disconnected: "neutral",
  pending: "warning",
  error: "danger",
};

export function ConnectionsPanel({
  open,
  connections,
  serviceAvailable,
  onClose,
  onPair,
  onChanged,
}: ConnectionsPanelProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error"; text: string } | null>(null);

  if (!open) return null;

  const runAction = async (connection: ConnectionOverview, action: "disconnect" | "reconnect") => {
    const key = `${connection.id}:${action}`;
    setBusy(key);
    setNotice(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        warning?: string;
        serviceConfirmed?: boolean;
      };
      if (!response.ok) {
        setNotice({
          type: "error",
          text: body.warning
            ? `${body.error ?? "Ação não confirmada."} ${body.warning}`
            : body.error ?? "Não foi possível concluir a ação.",
        });
      } else if (body.serviceConfirmed === false) {
        setNotice({ type: "warning", text: body.warning ?? "Ação registrada, mas não confirmada pelo serviço." });
      } else {
        setNotice({
          type: "success",
          text:
            action === "disconnect"
              ? "Conexão desconectada. Mensagens, conversas e credenciais foram preservadas."
              : "Reconexão solicitada. Nenhuma credencial foi apagada.",
        });
      }
      onChanged();
    } catch {
      setNotice({ type: "error", text: "Falha de rede ao contatar o servidor." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="connections-title">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="connections-title" className="text-lg font-semibold text-slate-900">Conexões WhatsApp</h2>
            <p className="mt-1 text-sm text-slate-500">
              Cada número tem sua própria sessão. Desconectar não exclui a conexão, as conversas nem as credenciais.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="Fechar">✕</button>
        </div>

        {!serviceAvailable && (
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            O serviço WhatsApp (Railway) não respondeu a esta consulta. Os estados abaixo refletem o banco de dados; as
            ações podem não ser confirmadas pelo serviço.
          </p>
        )}

        <div className="mt-4 space-y-3">
          {connections.length === 0 && (
            <p className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-slate-500">
              Nenhuma conexão cadastrada. Use “Conectar WhatsApp” para cadastrar o primeiro número.
            </p>
          )}
          {connections.map((connection) => {
            const disconnecting = busy === `${connection.id}:disconnect`;
            const reconnecting = busy === `${connection.id}:reconnect`;
            const liveConnected = connection.service_connected === true;
            return (
              <div key={connection.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{formatPhone(connection.phone_number)}</span>
                      <Badge variant={STATUS_VARIANT[connection.connection_status]}>
                        {CONNECTION_STATUS_LABELS[connection.connection_status]}
                      </Badge>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 text-[11px]",
                          liveConnected ? "text-emerald-600" : "text-slate-400",
                        )}
                        title="Estado reportado pelo serviço Baileys"
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", liveConnected ? "bg-emerald-500" : "bg-slate-300")} />
                        {connection.service_connected === null
                          ? "serviço indisponível"
                          : liveConnected
                            ? "sessão ativa"
                            : "sessão inativa"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {connection.seller_name || "Vendedor"} · {connection.account_type === "personal" ? "Pessoal" : "Business"}
                      {connection.auto_connect ? "" : " · não será restaurada automaticamente"}
                    </p>
                    {connection.service_last_close_code !== null && (
                      <p className="mt-1 text-[11px] text-slate-400">Último código de fechamento: {connection.service_last_close_code}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => onPair(connection)}>
                      {connection.connection_status === "connected" ? "Gerar novo código" : "Conectar"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busy) || (connection.connection_status === "disconnected" && !liveConnected)}
                      onClick={() => void runAction(connection, "disconnect")}
                    >
                      {disconnecting ? "Desconectando…" : "Desconectar"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(busy) || (connection.auto_connect && liveConnected)}
                      onClick={() => void runAction(connection, "reconnect")}
                    >
                      {reconnecting ? "Reconectando…" : "Reconectar"}
                    </Button>
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-slate-400">
                  ID {connection.id}
                  {connection.service_registered === false ? " · sessão sem credenciais registradas" : ""}
                  {connection.service_pairing_pending ? " · código de pareamento pendente" : ""}
                </p>
              </div>
            );
          })}
        </div>

        {notice && (
          <p
            role="status"
            className={cn(
              "mt-4 rounded-lg p-3 text-sm",
              notice.type === "success" && "bg-emerald-50 text-emerald-800",
              notice.type === "warning" && "bg-amber-50 text-amber-800",
              notice.type === "error" && "bg-rose-50 text-rose-700",
            )}
          >
            {notice.text}
          </p>
        )}

        <p className="mt-4 text-xs leading-5 text-slate-500">
          “Redefinir sessão” é uma operação separada e destrutiva apenas das credenciais locais; ela não é executada por
          esta tela. Para refazer o pareamento de um número, use Conectar com o mesmo número e a mesma conexão.
        </p>
      </div>
    </div>
  );
}
