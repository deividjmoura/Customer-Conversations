import type { NextRequest } from "next/server";
import { getSiteUrl } from "@/lib/supabase/config";

/**
 * Bloqueia envio cross-site antes de qualquer operação autenticada.
 * Aceita `origin` e, na ausência dele, `referer`.
 */
export function isSameOriginRequest(request: NextRequest, expectedSiteUrl = getSiteUrl()): boolean {
  // Aceita a origem canônica configurada e também o próprio host que recebeu a
  // requisição (Railway pode servir domínio gerado além do domínio canônico).
  // Em ambos os casos o navegador só envia esse `origin` se a página estiver
  // naquele host, portanto continua sendo proteção real contra CSRF.
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(expectedSiteUrl).origin);
  } catch {
    // configuração inválida: cai apenas na checagem de host
  }
  try {
    allowed.add(request.nextUrl.origin);
  } catch {
    // requisição sem URL válida: mantém apenas a origem configurada
  }

  let suppliedOrigin: string | null = request.headers.get("origin");
  if (!suppliedOrigin) {
    const referer = request.headers.get("referer");
    if (referer) {
      try {
        suppliedOrigin = new URL(referer).origin;
      } catch {
        suppliedOrigin = null;
      }
    }
  }
  if (!suppliedOrigin) return false;
  return allowed.has(suppliedOrigin);
}
