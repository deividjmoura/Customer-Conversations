/**
 * Endpoint reservado para a futura integração WhatsApp.
 *
 * Nenhum conector real nem verificação de assinatura está implementado.
 * Por isso, o endpoint falha de forma fechada e não reconhece eventos
 * externos como aceitos. A implementação deve ser habilitada junto com
 * um conector concreto, autenticação do provedor e persistência idempotente.
 */
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(_request: Request) {
  return NextResponse.json(
    {
      accepted: false,
      persisted: false,
      reason:
        "Webhook desativado. A integração real e a validação de assinatura ainda não foram implementadas.",
    },
    { status: 503 },
  );
}
