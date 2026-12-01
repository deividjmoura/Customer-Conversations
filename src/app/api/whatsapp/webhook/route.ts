/**
 * Endpoint de webhook externo deliberadamente desativado.
 *
 * O conector usado pelo produto é Baileys em um serviço privado separado;
 * ele grava via RPC restrita no Supabase. Este endpoint não aceita payloads
 * da Meta nem eventos enviados por terceiros.
 */
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(_request: Request) {
  return NextResponse.json(
    { accepted: false, persisted: false, reason: "Webhook externo não utilizado pelo conector Baileys." },
    { status: 503 },
  );
}
