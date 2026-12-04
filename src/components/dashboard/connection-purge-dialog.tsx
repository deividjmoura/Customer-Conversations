"use client";

import { useCallback, useEffect, useState } from "react";
import type { ConnectionOverview } from "@/lib/types";
import { prettyPhone } from "@/lib/design";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/overlay";
import { TextInput } from "@/components/ui/inputs";
import { Alert } from "@/components/ui/feedback";
import { CopyIcon, TrashIcon } from "@/components/ui/icons";
import { copyTextWithFallback } from "@/lib/copy-text";
import { canonicalConfirmationPhone, type PurgeReport } from "@/lib/whatsapp/connection-purge";

interface ConnectionPurgeDialogProps {
  connection: ConnectionOverview;
  open: boolean;
  onClose: () => void;
  /** Exclusão concluída e verificada em todas as camadas. */
  onPurged: () => void;
  /** Estado mudou (ex.: conexão marcada em exclusão após falha parcial). */
  onChanged?: () => void;
}

type Step = "review" | "confirm" | "done";

interface Preflight {
  phoneNumber: string | null;
  deletionRequestedAt: string | null;
  report: PurgeReport | null;
  explanations: string[];
}

interface Failure {
  message: string;
  explanations: string[];
  failedLayer: string | null;
  retryable: boolean;
}

const LAYER_LABELS: Record<string, string> = {
  validation: "Validação",
  session: "Sessão WhatsApp",
  pendingOperations: "Operações pendentes",
  ingestionJournal: "Journal de ingestão",
  outboundReceipts: "Receipts de envio",
  credentials: "Credenciais da sessão",
  storage: "Arquivos de mídia (Storage)",
  database: "Conversas e mensagens (banco)",
  verification: "Verificação final",
  memory: "Estado em memória",
};

function count(value: number | undefined): string {
  return typeof value === "number" ? value.toLocaleString("pt-BR") : "—";
}

/**
 * Exclusão definitiva com dupla confirmação: (1) revisar o que será apagado
 * e digitar o número completo; (2) confirmar explicitamente a
 * irreversibilidade. O servidor revalida tudo (admin, tenant, telefone,
 * conexão principal, atribuição do histórico).
 */
export function ConnectionPurgeDialog({ connection, open, onClose, onPurged, onChanged }: ConnectionPurgeDialogProps) {
  const [step, setStep] = useState<Step>("review");
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typedPhone, setTypedPhone] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const reset = useCallback(() => {
    setStep("review");
    setPreflight(null);
    setLoadError(null);
    setTypedPhone("");
    setAcknowledged(false);
    setFailure(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    reset();
    setLoading(true);
    void (async () => {
      try {
        const response = await fetch(`/api/whatsapp/connections/${connection.id}/purge`, { method: "GET" });
        const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (cancelled) return;
        if (!response.ok) {
          setLoadError(typeof body.error === "string" ? body.error : "Não foi possível carregar a pré-visualização da exclusão.");
          return;
        }
        setPreflight({
          phoneNumber: typeof body.phoneNumber === "string" ? body.phoneNumber : null,
          deletionRequestedAt: typeof body.deletionRequestedAt === "string" ? body.deletionRequestedAt : null,
          report: (body.report as PurgeReport | null) ?? null,
          explanations: Array.isArray(body.explanations) ? body.explanations.filter((item): item is string => typeof item === "string") : [],
        });
      } catch {
        if (!cancelled) setLoadError("Não foi possível carregar a pré-visualização da exclusão.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, connection.id, reset]);

  const close = () => {
    if (busy) return;
    onClose();
  };

  const blocked = (preflight?.explanations.length ?? 0) > 0;
  const phoneMatches = canonicalConfirmationPhone(typedPhone) === connection.phone_number;
  const canContinue = Boolean(preflight) && !blocked && !loading && !loadError && phoneMatches;

  const purge = async () => {
    if (busy || !phoneMatches || !acknowledged) return;
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/whatsapp/connections/${connection.id}/purge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedPhone: typedPhone, acknowledgeIrreversible: true }),
      });
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok && body.complete === true) {
        setStep("done");
        onPurged();
        return;
      }
      setFailure({
        message: typeof body.error === "string" ? body.error : "A exclusão não foi concluída.",
        explanations: Array.isArray(body.explanations) ? body.explanations.filter((item): item is string => typeof item === "string") : [],
        failedLayer: typeof body.failedLayer === "string" ? body.failedLayer : null,
        retryable: body.retryable === true,
      });
      if (body.state === "deleting") onChanged?.();
    } catch {
      setFailure({
        message: "Falha de rede durante a exclusão. A conexão pode ter sido bloqueada; abra novamente para retomar.",
        explanations: [],
        failedLayer: null,
        retryable: true,
      });
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const copyConnectionId = async () => {
    const copied = await copyTextWithFallback(connection.id);
    setCopyFeedback(copied ? "Identificação copiada." : "Não foi possível copiar a identificação.");
  };

  const report = preflight?.report;
  const footer =
    step === "done" ? (
      <Button variant="secondary" size="sm" onClick={onClose}>Fechar</Button>
    ) : step === "review" ? (
      <>
        <Button data-dialog-cancel="true" variant="secondary" size="sm" onClick={close} disabled={busy}>Cancelar</Button>
        <Button variant="danger" size="sm" disabled={!canContinue} onClick={() => setStep("confirm")}>
          Continuar
        </Button>
      </>
    ) : (
      <>
        <Button data-dialog-cancel="true" variant="secondary" size="sm" onClick={() => !busy && setStep("review")} disabled={busy}>
          Voltar
        </Button>
        <Button
          variant="danger-solid"
          size="sm"
          loading={busy}
          disabled={busy || !acknowledged || !phoneMatches}
          onClick={() => void purge()}
        >
          {busy ? "Excluindo…" : failure?.retryable ? "Tentar novamente" : "Excluir permanentemente"}
        </Button>
      </>
    );

  return (
    <Dialog
      className="wa-workspace"
      open={open}
      onClose={close}
      disableOverlayClose
      icon={<TrashIcon />}
      iconTone="danger"
      title="Excluir permanentemente"
      description="Apaga definitivamente esta conexão e todos os dados que pertencem somente a ela. Não pode ser desfeito."
      size="confirm"
      footer={footer}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-aux leading-5">
        <dt className="text-ink-3">Número</dt>
        <dd className="font-semibold text-ink">
          {connection.display_name && <span>{connection.display_name} · </span>}
          <span className="tabular-nums">{prettyPhone(connection.phone_number)}</span>
        </dd>
        <dt className="text-ink-3">Identificação</dt>
        <dd className="min-w-0 break-all font-mono text-ink-2">
          <span data-testid="purge-connection-id">{connection.id}</span>
          <div className="mt-1.5">
            <Button size="sm" variant="secondary" onClick={() => void copyConnectionId()}>
              <CopyIcon className="h-3.5 w-3.5" />
              Copiar identificação
            </Button>
          </div>
          {copyFeedback && <span role="status" className="mt-1 block font-sans text-caption text-ink-3">{copyFeedback}</span>}
        </dd>
      </dl>

      {step === "done" ? (
        <Alert tone="success" className="mt-3">
          Conexão excluída definitivamente. Todas as camadas foram verificadas.
        </Alert>
      ) : (
        <>
          {loading && <p className="mt-3 text-aux text-ink-3">Verificando o que será apagado…</p>}
          {loadError && <Alert tone="danger" className="mt-3">{loadError}</Alert>}

          {preflight && (
            <>
              {preflight.deletionRequestedAt && (
                <Alert tone="warning" className="mt-3">
                  A exclusão desta conexão já foi iniciada e não terminou. Ela continua bloqueada para novas mensagens e envios; confirme novamente para retomar.
                </Alert>
              )}
              <p className="mt-3 text-aux leading-5 text-ink-2">Serão apagados definitivamente:</p>
              <ul className="mt-1 list-disc pl-5 text-aux leading-5 text-ink-2">
                <li>{count(report?.conversations)} conversas e {count(report?.messages)} mensagens recebidas e enviadas;</li>
                <li>{count(report?.storage_objects)} arquivos de mídia no Storage e seus metadados;</li>
                <li>credenciais e diretório da sessão WhatsApp, journals, receipts e filas pendentes;</li>
                <li>o cadastro da conexão.</li>
              </ul>
              <p className="mt-2 text-aux leading-5 text-ink-3">
                Clientes/contatos ({count(report?.customers_linked)}, dos quais {count(report?.customers_shared_with_other_connections)} também usados por outras conexões) e suas notas são preservados. Outras conexões não são alteradas.
              </p>

              {blocked && (
                <Alert tone="danger" className="mt-3">
                  <p className="font-semibold">A exclusão está bloqueada:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {preflight.explanations.map((text) => <li key={text}>{text}</li>)}
                  </ul>
                </Alert>
              )}

              {!blocked && step === "review" && (
                <>
                  <p className="mt-3 text-aux leading-5 text-ink-2">Para confirmar, digite o número completo:</p>
                  <p className="mt-1 font-mono text-body font-semibold text-ink">{connection.phone_number}</p>
                  <TextInput
                    value={typedPhone}
                    onChange={(event) => setTypedPhone(event.target.value)}
                    placeholder="+5547999999999"
                    autoComplete="off"
                    className="mt-2 font-mono"
                    aria-label="Digite o número completo para confirmar a exclusão definitiva"
                  />
                  {typedPhone.trim() !== "" && !phoneMatches && (
                    <p className="mt-1 text-aux text-danger">O número digitado não corresponde a esta conexão.</p>
                  )}
                </>
              )}

              {!blocked && step === "confirm" && (
                <label className="mt-3 flex items-start gap-2 text-aux leading-5 text-ink">
                  <input
                    type="checkbox"
                    data-testid="purge-acknowledgement"
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer"
                    style={{ appearance: "auto", accentColor: "var(--primary)" }}
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                    disabled={busy}
                    aria-label="Entendo que a exclusão é definitiva"
                  />
                  <span>
                    Entendo que conversas, mensagens, mídias e credenciais de {prettyPhone(connection.phone_number)} serão apagadas definitivamente e não poderão ser recuperadas.
                  </span>
                </label>
              )}
            </>
          )}

          {failure && (
            <Alert tone="danger" className="mt-3">
              <p>{failure.message}</p>
              {failure.failedLayer && (
                <p className="mt-1">Camada com falha: {LAYER_LABELS[failure.failedLayer] ?? failure.failedLayer}.</p>
              )}
              {failure.explanations.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {failure.explanations.map((text) => <li key={text}>{text}</li>)}
                </ul>
              )}
              {failure.retryable && <p className="mt-1">Nada foi declarado como excluído. É seguro tentar novamente.</p>}
            </Alert>
          )}
        </>
      )}
    </Dialog>
  );
}
