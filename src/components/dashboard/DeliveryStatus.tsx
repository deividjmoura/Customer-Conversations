import { AlertCircle, Check, CheckCheck, Clock3 } from "lucide-react";
import type { MessageStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export type DeliveryState = MessageStatus | "pending" | "persist_pending" | "completed" | "ambiguous";
export interface DeliveryStatusProps { status: DeliveryState; className?: string }
const LABELS: Record<DeliveryState, string> = {
  pending: "Envio pendente", sent: "Enviada", delivered: "Entregue", read: "Lida", failed: "Falha no envio",
  persist_pending: "Enviada; persistência pendente", completed: "Envio reconciliado", ambiguous: "Entrega não confirmada",
};
/** Status is rendered as received. Persistence completion is never promoted to a read receipt. */
export function DeliveryStatus({ status, className }: DeliveryStatusProps) {
  const Icon = status === "pending" || status === "persist_pending" ? Clock3
    : status === "ambiguous" || status === "failed" ? AlertCircle
    : status === "read" || status === "delivered" ? CheckCheck : Check;
  return <span role="img" aria-label={LABELS[status]} title={LABELS[status]}
    className={cn("inline-flex shrink-0 align-middle", status === "read" && "text-wa-check-read", (status === "failed" || status === "ambiguous") && "text-danger", className)}>
    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
  </span>;
}
