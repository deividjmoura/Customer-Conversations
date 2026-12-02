import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import { getConnectionOverview } from "@/lib/data/connections";

export const dynamic = "force-dynamic";

/** Lista as conexões da organização com o estado ao vivo do serviço Baileys. */
export async function GET(request: NextRequest) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;

  const { connections, serviceAvailable } = await getConnectionOverview();
  return NextResponse.json(
    { connections, serviceAvailable },
    { headers: { "cache-control": "no-store" } },
  );
}
