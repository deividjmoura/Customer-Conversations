"use client";

import { useRef, useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { ACCOUNT_TYPE_LABELS, CONNECTION_STATUS_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { prettyPhone } from "@/lib/design";
import { connectionTone } from "@/lib/status";
import { Alert, Banner, EmptyState } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { StatusPill } from "@/components/ui/badge";
import { List, ListItem } from "@/components/ui/list";
import { PhoneIcon, PlugIcon, PlusIcon } from "@/components/ui/icons";
import { ConnectionDeleteControl } from "./connection-delete-control";
import { ConnectionResetControl } from "./connection-reset-control";
import { ConnectionRenameControl } from "./connection-rename-control";
import { ConnectionReadReceiptsControl } from "./connection-read-receipts-control";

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
  const skipHistoryBackOnCloseRef = useRef(false);
  const handleNewConnection = () => {
    // Ao trocar este diálogo pelo pareamento, não deixe o history.back()
    // assíncrono do modal atual fechar também o próximo diálogo.
    skipHistoryBackOnCloseRef.current = true;
    onNewConnection();
  };
  const handlePair = (connection: ConnectionOverview) => {
    skipHistoryBackOnCloseRef.current = true;
    onPair(connection);
  };
  return (
    <Dialog
      className="wa-workspace"
      open={open}
      onClose={onClose}
      skipHistoryBackOnCloseRef={skipHistoryBackOnCloseRef}
      title="Conexões WhatsApp"
      description="Cada número é uma conexão independente com sessão própria."
      icon={<PlugIcon />}
      size="connections"
      headerActions={
        <Button size="sm" variant="primary" onClick={handleNewConnection}>
          <PlusIcon className="h-4 w-4" />
          Nova conexão
        </Button>
      }
      footer={
        <>
          <span className="mr-auto max-w-md text-aux text-ink-3">
            Reconectar retoma a sessão existente; Novo código pareia novamente sem apagar conversas.
          </span>
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
        </>
      }
    >
      <ConnectionsContent
        connections={connections}
        serviceAvailable={serviceAvailable}
        onPair={handlePair}
        onNewConnection={handleNewConnection}
        onChanged={onChanged}
      />
    </Dialog>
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
  const [notice, setNotice] = useState<{
    type: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const runAction = async (
    connection: ConnectionOverview,
    action: "disconnect" | "reconnect",
  ) => {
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
        setNotice({
          type: "warning",
          text: body.warning ?? "Ação registrada, mas não confirmada pelo serviço.",
        });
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
    <div className="space-y-4">
      {!serviceAvailable && (
        <Banner tone="warning">
          Serviço de conexão indisponível no momento. As conversas salvas continuam acessíveis.
        </Banner>
      )}

      {connections.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface-2">
          <EmptyState
            icon={<PhoneIcon />}
            title="Nenhuma conexão cadastrada"
            description="Use “Nova conexão” para cadastrar o primeiro número e gerar o código de pareamento."
            action={
              <Button variant="primary" size="sm" onClick={onNewConnection}>
                <PlusIcon className="h-4 w-4" />
                Nova conexão
              </Button>
            }
          />
        </div>
      ) : (
        <List aria-label="Conexões WhatsApp cadastradas">
          {connections.map((connection) => {
            const disconnecting = busy === `${connection.id}:disconnect`;
            const reconnecting = busy === `${connection.id}:reconnect`;
            const liveConnected = connection.service_connected === true;
            const isConnected = connection.connection_status === "connected";
            const serviceDown = connection.service_connected === null;
            const neverPaired =
              !isConnected &&
              connection.connection_status === "pending" &&
              connection.service_registered === false;

            return (
              <ListItem
                key={connection.id}
                className="flex flex-col gap-3 max-[560px]:items-stretch min-[561px]:flex-row min-[561px]:items-center min-[561px]:justify-between"
              >
                {/* Esquerda: ícone + telefone (nunca quebra) + pílula + subtítulo */}
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={cn(
                      "flex h-10 w-10 shrink-0 items-center justify-center rounded-control",
                      isConnected
                        ? "bg-primary-tint text-primary"
                        : connection.connection_status === "error"
                          ? "bg-danger-tint text-danger"
                          : "bg-surface-2 text-ink-3",
                    )}
                  >
                    <PhoneIcon className="h-5 w-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="whitespace-nowrap text-base font-semibold tracking-tight text-ink">
                        {connection.display_name || prettyPhone(connection.phone_number)}
                      </h3>
                      {connection.display_name && (
                        <span className="text-aux tabular-nums text-ink-2">{prettyPhone(connection.phone_number)}</span>
                      )}
                      <StatusPill
                        tone={connectionTone(connection.connection_status)}
                        label={CONNECTION_STATUS_LABELS[connection.connection_status]}
                      />
                      {serviceDown && (
                        <StatusPill tone="neutral" label="Indisponível" />
                      )}
                      {connection.deletion_requested_at && (
                        <StatusPill tone="danger" label="Exclusão pendente" title="Exclusão definitiva iniciada e não concluída. A conexão está bloqueada; use o menu ⋯ para retomar." />
                      )}
                    </div>

                    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-aux text-ink-2">
                      <span>{ACCOUNT_TYPE_LABELS[connection.account_type]}</span>
                      <span className="text-ink-3" aria-hidden="true">
                        ·
                      </span>
                      <span>
                        {connection.auto_connect
                          ? "Reconexão automática"
                          : "Sem reconexão automática"}
                      </span>
                      {!isConnected && (
                        <>
                          <span className="text-ink-3" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-ink-3">
                            {neverPaired
                              ? "Gere o código e insira no celular para concluir"
                              : "Sessão desconectada — reconecte ou gere novo código"}
                          </span>
                        </>
                      )}
                      {connection.service_pairing_pending && (
                        <>
                          <span className="text-ink-3" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-medium text-primary">Código pendente</span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Direita: ações contextuais + menu ⋯ isolando a exclusão */}
                <div className="flex shrink-0 flex-wrap items-center gap-2 max-[560px]:pl-[52px]">
                  {isConnected ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={disconnecting}
                        disabled={Boolean(busy)}
                        onClick={() => void runAction(connection, "disconnect")}
                      >
                        Desconectar
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busy)}
                        onClick={() => onPair(connection)}
                      >
                        Novo código
                      </Button>
                    </>
                  ) : neverPaired ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={Boolean(busy)}
                      onClick={() => onPair(connection)}
                    >
                      Gerar código
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={reconnecting}
                        disabled={Boolean(busy) || (connection.auto_connect && liveConnected)}
                        onClick={() => void runAction(connection, "reconnect")}
                      >
                        Reconectar
                      </Button>

                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busy)}
                        onClick={() => onPair(connection)}
                      >
                        Novo código
                      </Button>
                    </>
                  )}

                  <ConnectionReadReceiptsControl connection={connection} onChanged={onChanged} />

                  <ConnectionRenameControl connection={connection} onRenamed={onChanged} />

                  <ConnectionResetControl connection={connection} onReset={onChanged} />

                  <ConnectionDeleteControl connection={connection} onDeleted={onChanged} />
                </div>
              </ListItem>
            );
          })}
        </List>
      )}

      {notice && (
        <Alert
          tone={
            notice.type === "success"
              ? "success"
              : notice.type === "warning"
                ? "warning"
                : "danger"
          }
        >
          {notice.text}
        </Alert>
      )}
    </div>
  );
}
