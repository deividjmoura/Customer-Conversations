/**
 * Webhook de integração WhatsApp — CONTRATO / ARQUITETURA (NÃO ativo).
 * =====================================================================
 * Este endpoint existe apenas para consolidar a arquitetura de
 * integração desacoplada do WhatsApp. Nessa etapa ele:
 *
 *   1. Recebe um evento que um conector externo futuro deverá enviar.
 *   2. Valida-o com o contrato `validateInboundEvent` (o parser é
 *      agnóstico ao provedor: Baileys, WPPConnect, Cloud API, etc.).
 *   3. Retorna um reconhecimento (ack), mas NÃO persiste nada, pois
 *      NENHUMA conexão real está implementada ou simulada.
 *
 * Na fase de integração real, o conector deverá chamar este endpoint
 * com eventos normalizados e a persistência será feita por um
 * `WhatsAppConnector` concreto (ver src/lib/whatsapp/connector.ts).
 *
 * IMPORTANTE: não há credenciais do WhatsApp aqui, nem sessões.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  validateInboundEvent,
  isInboundEvent,
  type WhatsAppEvent,
} from "@/lib/whatsapp/types";
import { WHATSAPP_INTEGRATION_NOTE } from "@/lib/whatsapp/connector";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export const runtime = "nodejs";

/**
 * Verifica uma assinatura opcional do webhook, se o conector a
 * fornecer no futuro. Não há nenhuma chave secreta no frontend; a
 * chave de assinatura, quando usada, é um header server-side.
 */
function isSignatureValid(_request: NextRequest, _sig: string | null): boolean {
  // Intentionally a stub: a validação real será adicionada junto com
  // o conector concreto. Nunca confiar em headers públicos sem assinatura.
  return true;
}

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        accepted: false,
        reason:
          "Supabase não configurado. O webhook está desativado até que a integração real seja implementada.",
      },
      { status: 503 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { accepted: false, reason: "Corpo da requisição inválido (JSON esperado)." },
      { status: 400 },
    );
  }

  // O payload pode vir como um evento normalizado único, ou como um
  // envelope com { "event": ... }. Cobrimos os dois formatos.
  const event: WhatsAppEvent =
    payload && typeof payload === "object" && "event" in (payload as object)
      ? ((payload as { event: WhatsAppEvent }).event ??
        (payload as unknown as WhatsAppEvent))
      : (payload as WhatsAppEvent);

  if (isInboundEvent(event)) {
    const normalized = validateInboundEvent(event);
    if (!normalized) {
      return NextResponse.json(
        {
          accepted: false,
          reason: "Evento normalizado inválido (contrato não respeitado).",
        },
        { status: 422 },
      );
    }

    // NUNCA persistir aqui sem um conector concreto. Reconhecemos o
    // recebimento e deixamos explícito que a integração está pendente.
    return NextResponse.json({
      accepted: true,
      external_message_id: normalized.external_message_id,
      persisted: false,
      note: WHATSAPP_INTEGRATION_NOTE,
    });
  }

  return NextResponse.json(
    { accepted: false, reason: "Evento sem suporte neste contrato." },
    { status: 422 },
  );
}
