import type { Message, MessageType } from "@/lib/types";
import { MESSAGE_TYPE_LABELS } from "@/lib/types";

export const NOTIFICATIONS_STORAGE_KEY = "cc-notifications-v1";
export const BASE_DOCUMENT_TITLE = "Customer Conversations";

export type BrowserNotificationPermission =
  | "granted"
  | "denied"
  | "default"
  | "unsupported";

export interface NotificationPreferences {
  /** Chave geral: ativa ou desativa todas as notificações do atendimento. */
  enabled: boolean;
  /** Notificação nativa na área de trabalho quando o usuário está fora da tela/aba. */
  desktop: boolean;
  /** Aviso sonoro discreto ao receber mensagens fora da conversa ativa ou fora da tela. */
  sound: boolean;
  /** Exibe trecho da mensagem no alerta (quando desligado, oculta o conteúdo). */
  showPreview: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  enabled: true,
  desktop: true,
  sound: true,
  showPreview: true,
};

export function parseNotificationPreferences(
  raw: string | null | undefined,
): NotificationPreferences {
  if (!raw) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  try {
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences> | null;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    }
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_NOTIFICATION_PREFERENCES.enabled,
      desktop:
        typeof parsed.desktop === "boolean"
          ? parsed.desktop
          : DEFAULT_NOTIFICATION_PREFERENCES.desktop,
      sound:
        typeof parsed.sound === "boolean"
          ? parsed.sound
          : DEFAULT_NOTIFICATION_PREFERENCES.sound,
      showPreview:
        typeof parsed.showPreview === "boolean"
          ? parsed.showPreview
          : DEFAULT_NOTIFICATION_PREFERENCES.showPreview,
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

export function loadNotificationPreferences(): NotificationPreferences {
  if (typeof window === "undefined") {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
  try {
    return parseNotificationPreferences(
      window.localStorage.getItem(NOTIFICATIONS_STORAGE_KEY),
    );
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

export function saveNotificationPreferences(prefs: NotificationPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // armazenamento indisponível (modo privado restrito)
  }
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") {
    return "unsupported";
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") {
    return "unsupported";
  }
  if (window.Notification.permission === "granted") return "granted";
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return window.Notification.permission;
  }
}

export interface NotificationDecisionInput {
  preferences: NotificationPreferences;
  permission: BrowserNotificationPermission;
  message: Pick<Message, "direction" | "source" | "conversation_id">;
  /** True quando document.visibilityState === "hidden" ou !document.hasFocus(). */
  isOutOfScreen: boolean;
  /** Conversas atualmente abertas e visíveis na tela (1 ou até 2 no modo dividido). */
  visibleConversationIds: string[];
}

export interface NotificationDecision {
  shouldShowDesktop: boolean;
  shouldPlaySound: boolean;
}

/**
 * Decide quais canais de alerta disparar para uma mensagem recém-chegada:
 * - Nunca notifica mensagens enviadas pela equipe (outbound) nem carga histórica ("history");
 * - Nunca notifica quando a chave mestre `enabled` está desligada;
 * - Alerta nativo na área de trabalho dispara quando o atendente está fora da tela
 *   (outra aba, janela minimizada ou outro aplicativo);
 * - Som dispara quando o atendente está fora da tela OU quando a mensagem chega em
 *   uma conversa que não está visível no momento (ex.: está no Quadro ou em outro chat).
 */
export function evaluateInboundNotification(
  input: NotificationDecisionInput,
): NotificationDecision {
  const { preferences, permission, message, isOutOfScreen, visibleConversationIds } = input;

  if (!preferences.enabled) {
    return { shouldShowDesktop: false, shouldPlaySound: false };
  }
  if (message.direction !== "inbound") {
    return { shouldShowDesktop: false, shouldPlaySound: false };
  }
  if (message.source === "history") {
    return { shouldShowDesktop: false, shouldPlaySound: false };
  }

  const isConversationCurrentlyVisible =
    !isOutOfScreen && visibleConversationIds.includes(message.conversation_id);

  const shouldShowDesktop =
    isOutOfScreen && preferences.desktop && permission === "granted";

  const shouldPlaySound =
    preferences.sound && (isOutOfScreen || !isConversationCurrentlyVisible);

  return { shouldShowDesktop, shouldPlaySound };
}

export function formatNotificationBody(options: {
  content?: string | null;
  messageType?: MessageType | null;
  showPreview: boolean;
}): string {
  const { content, messageType, showPreview } = options;
  if (!showPreview) {
    return "Nova mensagem recebida";
  }
  const trimmed = content?.trim() ?? "";
  if (messageType && messageType !== "text") {
    const label = MESSAGE_TYPE_LABELS[messageType] ?? "Anexo";
    return trimmed ? `${label}: ${trimmed.slice(0, 140)}` : `${label} recebido`;
  }
  if (!trimmed) return "Nova mensagem recebida";
  return trimmed.length > 160 ? `${trimmed.slice(0, 157)}…` : trimmed;
}

export function formatDocumentTitleWithUnread(
  unreadCount: number,
  enabled: boolean,
  baseTitle: string = BASE_DOCUMENT_TITLE,
): string {
  if (!enabled || unreadCount <= 0) return baseTitle;
  const badge = unreadCount > 99 ? "99+" : String(unreadCount);
  return `(${badge}) ${baseTitle}`;
}

/**
 * Controle simples de deduplicação em memória com tamanho limitado para evitar
 * notificar duas vezes o mesmo ID de mensagem entre canais Realtime e polling.
 */
export function createSeenMessageTracker(maxSize = 400) {
  const seen = new Set<string>();
  return {
    markIfNew(id: string | null | undefined): boolean {
      if (!id) return false;
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > maxSize) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    },
    has(id: string): boolean {
      return seen.has(id);
    },
  };
}

let sharedAudioContext: AudioContext | null = null;

/**
 * Reproduz um toque duplo suave sintetizado via Web Audio API (sem arquivos externos).
 * Respeita políticas de autoplay do navegador sem lançar exceções.
 */
export function playNotificationChime(): void {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!sharedAudioContext || sharedAudioContext.state === "closed") {
      sharedAudioContext = new AudioCtx();
    }
    const ctx = sharedAudioContext;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const notes = [
      { freq: 587.33, start: now, duration: 0.14 }, // D5
      { freq: 880.0, start: now + 0.09, duration: 0.22 }, // A5
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, note.start);

      gain.gain.setValueAtTime(0.0001, note.start);
      gain.gain.linearRampToValueAtTime(0.11, note.start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(note.start);
      osc.stop(note.start + note.duration + 0.02);
    }
  } catch {
    // Web Audio bloqueado antes da primeira interação do usuário
  }
}

export interface DesktopNotificationOptions {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
  autoCloseMs?: number;
}

/**
 * Exibe uma notificação nativa do navegador agrupada por `tag` (substitui alertas
 * anteriores da mesma conversa em vez de empilhar dezenas de janelas).
 */
export function showDesktopNotification({
  title,
  body,
  tag,
  onClick,
  autoCloseMs = 7000,
}: DesktopNotificationOptions): Notification | null {
  if (
    typeof window === "undefined" ||
    typeof window.Notification === "undefined" ||
    window.Notification.permission !== "granted"
  ) {
    return null;
  }

  try {
    const notification = new window.Notification(title, {
      body,
      tag,
      silent: true, // o som é controlado separadamente pelo nosso Web Audio chime
    });

    const timer =
      autoCloseMs > 0 ? window.setTimeout(() => notification.close(), autoCloseMs) : null;

    notification.onclick = (event) => {
      event.preventDefault();
      if (timer !== null) window.clearTimeout(timer);
      window.focus();
      onClick?.();
      notification.close();
    };

    return notification;
  } catch {
    return null;
  }
}
