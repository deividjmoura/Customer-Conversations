"use client";

import { useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, CONNECTION_STATUS_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { prettyPhone } from "@/lib/design";
import { connectionTone } from "@/lib/status";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/overlay";
import { StatusPill } from "@/components/ui/badge";
import { PhoneIcon, PlugIcon, PlusIcon, WifiIcon, WifiOffIcon } from "@/components/ui/icons";
import { ConnectionDeleteControl } from "./connection-delete-control";
import { ConnectionResetControl } from "./connection-reset-control";

interface ConnectionsPanelProps {
  open: boolean;
  connections: ConnectionOverview[];
  serviceAvailable: boolean;
  onClose: () => void;
  onPair: (connection: ConnectionOverview) => void;
  /** Abre o fluxo de cadastro (pareamento) para um número novo. */
  onNewConnection: () => void;
  onChanged: () => void;
}

export function ConnectionsPanel({
  open,
  connections,
  serviceAvailable,
  onClose,
  onPair,
  onNewConnection,
  onChanged,
}: ConnectionsPanelProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Conexões WhatsApp"
      description="Cada número tem sessão própria. Desconectar não exclui a conexão, as conversas nem as credenciais."
      icon={<PlugIcon className="h-4 w-4" />}
      size="lg"
      headerActions={
        <Button size="sm" className="h-8 gap-1.5" onClick={onNewConnection}>
          <PlusIcon className="h-3.5 w-3.5" />
          Nova conexão
        </Button>
      }
      footer={
        <>
          <span className="mr-auto max-w-sm text-[11px] leading-4 text-ink-subtle">
            “Redefinir sessão” exige confirmação digitando o telefone e apaga somente as credenciais locais
            do número selecionado; conversas e mensagens são preservadas. Sessões ativas precisam ser desconectadas antes.
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Fechar
          </Button>
        </>
      }
    >
      <ConnectionsContent
        connections={connections}
        serviceAvailable={serviceAvailable}
        onPair={onPair}
        onNewConnection={onNewConnection}
        onChanged={onChanged}
      />
    </Modal>
  );
}

/**
 * Conteúdo da página Conexões (cadastro, lista e ações por número), separado
 * do chrome do modal para reuso e testabilidade fora do portal.
 */
export function ConnectionsContent({
  connections,
  serviceAvailable,
  onPair,
  onNewConnection,
  onChanged,
}: Omit<ConnectionsPanelProps, "open" | "onClose">) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "warning" | "error"; text: string } | null>(
    null,
  );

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
      <div className="space-y-3">
        {!serviceAvailable && (
          <Alert tone="warning" title="Serviço WhatsApp indisponível">
            O serviço (Railway) não respondeu a esta consulta. Os estados abaixo vêm do banco de dados e as
            ações podem não ser confirmadas pelo serviço.
          </Alert>
        )}

        {connections.length === 0 && (
          <div className="rounded-panel border border-dashed border-line px-4 py-10 text-center">
            <p className="text-[13px] font-semibold text-ink">Nenhuma conexão cadastrada</p>
            <p className="mx-auto mt-1 max-w-xs text-[11.5px] leading-5 text-ink-subtle">
              Use “Nova conexão” para cadastrar o primeiro número e gerar o código de pareamento.
            </p>
            <Button size="sm" className="mt-4 gap-1.5" onClick={onNewConnection}>
              <PlusIcon className="h-3.5 w-3.5" />
              Nova conexão
            </Button>
          </div>
        )}

        {connections.map((connection) => {
          const disconnecting = busy === `${connection.id}:disconnect`;
          const reconnecting = busy === `${connection.id}:reconnect`;
          const liveConnected = connection.service_connected === true;

          return (
            <article
              key={connection.id}
              className="rounded-panel border border-line bg-surface p-3.5 shadow-card"
            >
              <div className="flex flex-wrap items-start gap-3">
                <span
                  className={cn(
                    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset",
                    connection.connection_status === "connected"
                      ? "bg-success-soft text-success ring-success/15"
                      : connection.connection_status === "error"
                        ? "bg-danger-soft text-danger ring-danger/15"
                        : "bg-raised text-ink-subtle ring-line",
                  )}
                >
                  <PhoneIcon className="h-4 w-4" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13.5px] font-semibold tracking-tight text-ink">
                      {prettyPhone(connection.phone_number)}
                    </h3>
                    <StatusPill
                      tone={connectionTone(connection.connection_status)}
                      label={CONNECTION_STATUS_LABELS[connection.connection_status]}
                    />
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 text-[10.5px] font-medium",
                        liveConnected ? "text-success" : "text-ink-faint",
                      )}
                      title="Estado reportado pelo serviço Baileys"
                    >
                      {liveConnected ? <WifiIcon className="h-3 w-3" /> : <WifiOffIcon className="h-3 w-3" />}
                      {connection.service_connected === null
                        ? "serviço indisponível"
                        : liveConnected
                          ? "sessão ativa"
                          : "sessão inativa"}
                    </span>
                  </div>

                  <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-ink-subtle">
                    {/* TODO(vendedores): exibição do vendedor oculta
                        temporariamente — funcionalidade "Vendedores" removida
                        da interface. connection.seller_name segue no modelo. */}
                    <span aria-hidden>·</span>
                    <span>{ACCOUNT_TYPE_LABELS[connection.account_type]}</span>
                    {!connection.auto_connect && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="text-warning">não restaura automaticamente</span>
                      </>
                    )}
                    {connection.service_pairing_pending && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="text-accent">código pendente</span>
                      </>
                    )}
                  </p>

                  <p className="mt-1 truncate font-mono text-[10.5px] text-ink-faint" title={connection.id}>
                    {connection.id}
                    {connection.service_last_close_code !== null
                      ? ` · fechamento ${connection.service_last_close_code}`
                      : ""}
                    {connection.service_registered === false ? " · sem credenciais" : ""}
                  </p>
                </div>

                <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
                  <Button size="sm" className="h-8" onClick={() => onPair(connection)}>
                    {connection.connection_status === "connected" ? "Novo código" : "Conectar"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8"
                    disabled={Boolean(busy) || (connection.connection_status === "disconnected" && !liveConnected)}
                    onClick={() => void runAction(connection, "disconnect")}
                  >
                    {disconnecting && <Spinner className="h-3.5 w-3.5" />}
                    Desconectar
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8"
                    disabled={Boolean(busy) || (connection.auto_connect && liveConnected)}
                    onClick={() => void runAction(connection, "reconnect")}
                  >
                    {reconnecting && <Spinner className="h-3.5 w-3.5" />}
                    Reconectar
                  </Button>
                  <ConnectionResetControl connection={connection} onReset={onChanged} />
                  <ConnectionDeleteControl connection={connection} onDeleted={onChanged} />
                </div>
              </div>
            </article>
          );
        })}

        {notice && (
          <Alert tone={notice.type === "success" ? "success" : notice.type === "warning" ? "warning" : "danger"}>
            {notice.text}
          </Alert>
        )}
      </div>
  );
}
