import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConnectionOverview, WhatsAppAccountType, WhatsAppConnectionStatus } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";
import { fetchServiceConnections } from "@/lib/whatsapp/connection-service";

export interface ConnectionRecord {
  id: string;
  seller_id: string;
  phone_number: string;
  display_name: string | null;
  account_type: WhatsAppAccountType;
  connection_status: WhatsAppConnectionStatus;
  auto_connect: boolean | null;
  /** Envio de confirmações de leitura ao WhatsApp (opcional, padrão off). */
  send_read_receipts?: boolean | null;
  disconnected_at: string | null;
  deletion_requested_at?: string | null;
  sellers: { name: string } | { name: string }[] | null;
}

export const CONNECTION_OVERVIEW_SELECT =
  "id, seller_id, phone_number, display_name, account_type, connection_status, auto_connect, send_read_receipts, disconnected_at, deletion_requested_at, sellers ( name )";

function sellerName(sellers: ConnectionRecord["sellers"]): string {
  if (!sellers) return "";
  if (Array.isArray(sellers)) return sellers[0]?.name ?? "";
  return sellers.name ?? "";
}

function serviceStatusMap(connections: Record<string, unknown>[]) {
  const map = new Map<string, Record<string, unknown>>();
  for (const item of connections) {
    const id = typeof item.connectionId === "string" ? item.connectionId : null;
    if (id) map.set(id, item);
  }
  return map;
}

export function mergeConnectionOverviewRows(
  rows: ConnectionRecord[],
  service: { ok: true; connections: Record<string, unknown>[] } | { ok: false; error: string },
): { connections: ConnectionOverview[]; serviceAvailable: boolean } {
  const live = serviceStatusMap(service.ok ? service.connections : []);
  const connections = rows.map((row) => {
    const state = live.get(row.id);
    const flag = (key: string) => (typeof state?.[key] === "boolean" ? (state[key] as boolean) : null);
    const closeCode = state?.lastCloseCode;
    return {
      id: row.id,
      seller_id: row.seller_id,
      seller_name: sellerName(row.sellers),
      phone_number: row.phone_number,
      display_name: row.display_name ?? null,
      account_type: row.account_type,
      connection_status: row.connection_status,
      auto_connect: row.auto_connect !== false,
      send_read_receipts: row.send_read_receipts === true,
      disconnected_at: row.disconnected_at,
      service_connected: flag("connected"),
      service_registered: flag("registered"),
      service_pairing_pending: flag("pairingPending"),
      service_last_close_code: typeof closeCode === "number" ? closeCode : null,
      deletion_requested_at: row.deletion_requested_at ?? null,
    } satisfies ConnectionOverview;
  });

  return { connections, serviceAvailable: service.ok };
}

/**
 * Lista as conexões da organização com o estado ao vivo do serviço.
 * O serviço é best-effort: se estiver fora, a lista do banco continua válida e
 * a interface mostra que o estado ao vivo está indisponível.
 */
export async function getConnectionOverview(
  {
    withService = true,
    serviceTimeoutMs = 3_000,
    supabase: existingClient,
  }: {
    withService?: boolean;
    serviceTimeoutMs?: number;
    supabase?: SupabaseClient | null;
  } = {},
): Promise<{
  connections: ConnectionOverview[];
  serviceAvailable: boolean;
}> {
  const supabase = existingClient ?? (await createClient());
  if (!supabase) return { connections: [], serviceAvailable: false };

  const [dbResult, service] = await Promise.all([
    supabase
      .from("whatsapp_connections")
      .select(CONNECTION_OVERVIEW_SELECT)
      .order("created_at", { ascending: true }),
    withService
      ? fetchServiceConnections({ timeoutMs: serviceTimeoutMs })
      : Promise.resolve({ ok: false as const, error: "not_requested" }),
  ]);

  if (dbResult.error) {
    console.error("WhatsApp connections query failed.");
    return { connections: [], serviceAvailable: false };
  }

  return mergeConnectionOverviewRows((dbResult.data ?? []) as ConnectionRecord[], service);
}
