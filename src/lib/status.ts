import type {
  ConversationStatus,
  WhatsAppConnectionStatus,
} from "@/lib/types";

/**
 * Tons semânticos únicos do produto. Todo selo/indicador de estado passa por
 * aqui — assim "Conectado" nunca aparece verde em uma tela e cinza em outra.
 */
export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";

export const CONNECTION_TONE: Record<WhatsAppConnectionStatus, Tone> = {
  connected: "success",
  pending: "warning",
  disconnected: "neutral",
  error: "danger",
};

export const CONVERSATION_TONE: Record<ConversationStatus, Tone> = {
  open: "accent",
  pending: "warning",
  resolved: "success",
  closed: "neutral",
};

export function connectionTone(status: WhatsAppConnectionStatus): Tone {
  return CONNECTION_TONE[status] ?? "neutral";
}

export function conversationTone(status: ConversationStatus): Tone {
  return CONVERSATION_TONE[status] ?? "neutral";
}

/** Classes do selo (fundo suave + texto forte) por tom. */
export const TONE_PILL: Record<Tone, string> = {
  neutral: "bg-raised text-ink-muted ring-line",
  accent: "bg-accent-soft text-accent-strong ring-accent-ring/60",
  success: "bg-success-soft text-success ring-success/20",
  warning: "bg-warning-soft text-warning ring-warning/20",
  danger: "bg-danger-soft text-danger ring-danger/20",
  info: "bg-info-soft text-info ring-info/20",
};

/** Cor do ponto indicador por tom. */
export const TONE_DOT: Record<Tone, string> = {
  neutral: "bg-ink-faint",
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
};

/**
 * Selo textual curto de conexão (o rótulo completo fica no tooltip), evitando
 * cabeçalhos longos em telas estreitas.
 */
export function shortConnectionLabel(status: WhatsAppConnectionStatus): string {
  switch (status) {
    case "connected":
      return "Conectado";
    case "pending":
      return "Pareando";
    case "disconnected":
      return "Desconectado";
    case "error":
      return "Erro";
    default:
      return "Desconhecido";
  }
}
