import {
  format,
  formatDistanceToNow,
  isToday,
  isYesterday,
  parseISO,
} from "date-fns";
import { ptBR } from "date-fns/locale";

function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = parseISO(value);
  return isNaN(d.getTime()) ? null : d;
}

/** Hora curta de uma mensagem: 14:35 */
export function formatMessageTime(value: string): string {
  const d = toDate(value);
  return d ? format(d, "HH:mm") : "";
}

/** Horário relativo curto para a lista (Hoje 14:35 / Ontem / 03/12). */
export function formatListTime(value: string | null): string {
  const d = toDate(value);
  if (!d) return "";
  if (isToday(d)) return `Hoje ${format(d, "HH:mm")}`;
  if (isYesterday(d)) return `Ontem ${format(d, "HH:mm")}`;
  return format(d, "dd/MM HH:mm");
}

/** Hora compacta para cartões: 14:35 / Ontem / 03/12. */
export function formatCardTime(value: string | null): string {
  const d = toDate(value);
  if (!d) return "";
  if (isToday(d)) return format(d, "HH:mm");
  if (isYesterday(d)) return "Ontem";
  return format(d, "dd/MM");
}

/** Separador de dia: Hoje / Ontem / sexta-feira, 03 de dezembro */
export function formatDaySeparator(value: string): string {
  const d = toDate(value);
  if (!d) return "";
  if (isToday(d)) return "Hoje";
  if (isYesterday(d)) return "Ontem";
  return format(d, "EEEE, dd 'de' MMMM", { locale: ptBR });
}

/** Data e hora completa para a área de informações. */
export function formatFullDateTime(value: string | null): string {
  const d = toDate(value);
  if (!d) return "—";
  return format(d, "dd 'de' MMMM 'às' HH:mm", { locale: ptBR });
}

/** Data curta: 03/12/2025 */
export function formatShortDate(value: string | null): string {
  const d = toDate(value);
  if (!d) return "—";
  return format(d, "dd/MM/yyyy");
}

/** Tempo relativo: "há 3 horas". */
export function formatRelative(value: string | null): string {
  const d = toDate(value);
  if (!d) return "";
  return formatDistanceToNow(d, { addSuffix: true, locale: ptBR });
}
