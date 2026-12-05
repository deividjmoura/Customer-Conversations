/**
 * Endpoint de webhook externo deliberadamente desativado.
 *
 * O conector usado pelo produto é Baileys em um serviço privado separado;
 * ele grava via RPC restrita no Supabase. Este endpoint não aceita payloads
 * da Meta nem eventos enviados por terceiros. Quando `WHATSAPP_WEBHOOK_SECRET`
 * estiver configurado, assinaturas HMAC-SHA256 inválidas ou ausentes são
 * rejeitadas na borda com 401 antes de qualquer outra resposta.
 */
import { NextResponse } from "next/server";
import { verifyHmacSignature } from "@/lib/http/webhook-signature";
import { logStructured, resolveRequestId } from "@/lib/observability/logger";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const requestId = resolveRequestId(request);
  const secret = process.env.WHATSAPP_WEBHOOK_SECRET?.trim();
  if (secret) {
    const rawBody = await request.text().catch(() => "");
    const signature =
      request.headers.get("x-hub-signature-256") ??
      request.headers.get("x-webhook-signature");
    if (!verifyHmacSignature(rawBody, signature, secret)) {
      logStructured("warn", "webhook.signature_rejected", {
        requestId,
        hasSignature: Boolean(signature),
      });
      return NextResponse.json(
        { accepted: false, persisted: false, reason: "Assinatura de webhook inválida." },
        { status: 401, headers: { "x-request-id": requestId } },
      );
    }
  }

  return NextResponse.json(
    { accepted: false, persisted: false, reason: "Webhook externo não utilizado pelo conector Baileys." },
    { status: 503, headers: { "x-request-id": requestId } },
  );
}
