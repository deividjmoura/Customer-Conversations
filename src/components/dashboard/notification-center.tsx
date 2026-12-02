"use client";

import { useRef, useState } from "react";
import type {
  BrowserNotificationPermission,
  NotificationPreferences,
} from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { BellIcon, BellOffIcon, VolumeIcon, XIcon } from "@/components/ui/icons";

interface NotificationCenterProps {
  preferences: NotificationPreferences;
  permission: BrowserNotificationPermission;
  onChange: (next: NotificationPreferences) => void;
  onRequestPermission: () => Promise<BrowserNotificationPermission>;
  onTestNotification: () => void;
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled = false,
  onToggle,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 py-2.5",
        disabled && "opacity-45",
      )}
    >
      <div className="min-w-0 flex-1">
        <label
          htmlFor={id}
          className={cn(
            "block text-body font-medium text-ink",
            !disabled && "cursor-pointer",
          )}
        >
          {label}
        </label>
        <p className="mt-0.5 text-caption leading-4 text-ink-3">{description}</p>
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onToggle(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 ease-emphasized disabled:cursor-not-allowed",
          checked
            ? "border-primary bg-primary"
            : "border-line-strong bg-surface-2",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-block h-4 w-4 rounded-full bg-surface shadow-e1 transition-transform duration-150 ease-emphasized",
            checked ? "translate-x-[22px]" : "translate-x-0.5",
          )}
        />
      </button>
    </div>
  );
}

export function NotificationCenter({
  preferences,
  permission,
  onChange,
  onRequestPermission,
  onTestNotification,
}: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const handleMasterToggle = async (enabled: boolean) => {
    onChange({ ...preferences, enabled });
    if (enabled && preferences.desktop && permission === "default") {
      setRequesting(true);
      try {
        await onRequestPermission();
      } finally {
        setRequesting(false);
      }
    }
  };

  const handleRequestClick = async () => {
    setRequesting(true);
    try {
      await onRequestPermission();
    } finally {
      setRequesting(false);
    }
  };

  const needsBrowserGrant =
    preferences.enabled && preferences.desktop && permission === "default";
  const desktopReady =
    preferences.enabled && preferences.desktop && permission === "granted";

  const buttonLabel = preferences.enabled
    ? needsBrowserGrant
      ? "Notificações ativas (clique para autorizar alertas do navegador)"
      : "Notificações ativas"
    : "Notificações desativadas";

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={buttonLabel}
        title={buttonLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "relative inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors duration-150 ease-emphasized",
          !preferences.enabled
            ? "bg-surface-2 text-ink-3 hover:text-ink"
            : open
              ? "bg-surface-2 text-ink"
              : "text-ink-2 hover:bg-surface-2 hover:text-ink",
        )}
      >
        {preferences.enabled ? (
          <BellIcon className="h-5 w-5" />
        ) : (
          <BellOffIcon className="h-5 w-5" />
        )}

        {preferences.enabled && (needsBrowserGrant || desktopReady) && (
          <span
            aria-hidden="true"
            className={cn(
              "absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-surface",
              needsBrowserGrant ? "bg-warn" : "bg-ok",
            )}
          />
        )}
      </button>

      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchorRef={containerRef}
        triggerRef={triggerRef}
        align="right"
        role="dialog"
        aria-label="Configurações de notificações"
        className="w-[21.5rem] p-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-body font-semibold text-ink">Notificações</p>
            <p className="mt-0.5 text-caption text-ink-3">
              {preferences.enabled
                ? "Ativas quando chegam novas mensagens"
                : "Desativadas neste navegador"}
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar configurações de notificações"
            onClick={() => setOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-control text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Chave mestre: Ativar / Desativar */}
        <div className="mt-3 rounded-md border border-line bg-surface-2 px-3 py-0.5">
          <ToggleRow
            id="notif-master-switch"
            label={preferences.enabled ? "Notificações ativadas" : "Notificações desativadas"}
            description="Controla alertas fora da tela, som e contador na aba"
            checked={preferences.enabled}
            onToggle={(next) => void handleMasterToggle(next)}
          />
        </div>

        {/* Estado da permissão nativa do navegador */}
        {preferences.enabled && preferences.desktop && permission !== "granted" && (
          <div className="mt-3 rounded-md border border-warn-border bg-warn-tint p-3">
            {permission === "default" ? (
              <div className="space-y-2">
                <p className="text-caption font-medium leading-4 text-warn">
                  Permita alertas no navegador para ser avisado quando estiver em outra aba ou janela.
                </p>
                <Button
                  size="sm"
                  variant="primary"
                  loading={requesting}
                  onClick={() => void handleRequestClick()}
                  className="w-full"
                >
                  Permitir alertas no navegador
                </Button>
              </div>
            ) : permission === "denied" ? (
              <p className="text-caption leading-4 text-warn">
                Permissão bloqueada no navegador. Libere nas configurações do site (ícone de cadeado) para ver alertas na área de trabalho. O som e o contador na aba continuam ativos.
              </p>
            ) : (
              <p className="text-caption leading-4 text-warn">
                Este navegador não suporta janelas nativas de alerta. O aviso sonoro e o contador na aba do navegador continuam funcionando.
              </p>
            )}
          </div>
        )}

        {/* Preferências detalhadas */}
        <div className="mt-2 divide-y divide-line">
          <ToggleRow
            id="notif-desktop-switch"
            label="Alertas fora da tela"
            description="Mostra notificação do sistema quando a aba está em segundo plano"
            checked={preferences.desktop}
            disabled={!preferences.enabled}
            onToggle={async (desktop) => {
              onChange({ ...preferences, desktop });
              if (desktop && permission === "default") {
                await handleRequestClick();
              }
            }}
          />

          <ToggleRow
            id="notif-sound-switch"
            label="Som de nova mensagem"
            description="Toque suave estilo WhatsApp Web"
            checked={preferences.sound}
            disabled={!preferences.enabled}
            onToggle={(sound) => onChange({ ...preferences, sound })}
          />

          <ToggleRow
            id="notif-preview-switch"
            label="Mostrar prévia da mensagem"
            description="Exibe o trecho recebido no corpo da notificação"
            checked={preferences.showPreview}
            disabled={!preferences.enabled}
            onToggle={(showPreview) => onChange({ ...preferences, showPreview })}
          />
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
          <span className="text-caption text-ink-3">
            {desktopReady
              ? "Área de trabalho autorizada"
              : preferences.enabled
                ? "Som e aba ativos"
                : "Silenciado"}
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={!preferences.enabled}
            title={
              !preferences.enabled
                ? "Ative as notificações acima para testar"
                : "Disparar som e alerta de teste"
            }
            onClick={onTestNotification}
          >
            <VolumeIcon className="h-3.5 w-3.5" />
            Testar alerta
          </Button>
        </div>
      </Popover>
    </div>
  );
}
