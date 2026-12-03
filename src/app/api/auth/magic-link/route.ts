import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/auth/safe-redirect";
import {
  formatAuthError,
  isUserNotRegisteredOtpError,
} from "@/lib/auth/auth-error";
import {
  normalizeAndValidateEmail,
  normalizeInviteToken,
  sanitizeOptionalLabel,
} from "@/lib/auth/email-validation";
import {
  extractClientRateLimitKey,
  magicLinkRateLimiter,
} from "@/lib/auth/rate-limit";
import { LEGAL_DOCUMENT_VERSIONS } from "@/lib/legal/supplier";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

interface MagicLinkRequestBody {
  email?: unknown;
  intent?: unknown;
  fullName?: unknown;
  organizationName?: unknown;
  inviteToken?: unknown;
  next?: unknown;
  acceptedTerms?: unknown;
  acceptedPrivacy?: unknown;
}

function resolveCanonicalOrigin(request: NextRequest): string {
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configuredSite) {
    try {
      const parsed = new URL(configuredSite);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Fallback seguro para a origem da requisição atual.
    }
  }
  return new URL(request.url).origin;
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Origem da solicitação não autorizada." },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase não configurado neste ambiente." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let body: MagicLinkRequestBody;
  try {
    body = (await request.json()) as MagicLinkRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Solicitação inválida. Informe seu endereço de e-mail." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const intent =
    body.intent === "signup" || body.intent === "login" ? body.intent : null;
  if (!intent) {
    return NextResponse.json(
      { error: "Tipo de acesso inválido." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const emailValidation = normalizeAndValidateEmail(body.email);
  if (!emailValidation.ok) {
    return NextResponse.json(
      { error: emailValidation.error },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  const email = emailValidation.email;

  let inviteToken: string | null = null;
  if (typeof body.inviteToken === "string" && body.inviteToken.trim() !== "") {
    inviteToken = normalizeInviteToken(body.inviteToken);
    if (!inviteToken) {
      return NextResponse.json(
        { error: "Este link de convite é inválido." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  if (intent === "signup") {
    if (body.acceptedTerms !== true || body.acceptedPrivacy !== true) {
      return NextResponse.json(
        {
          error:
            "Confirme o aceite dos Termos de Uso e a ciência da Política de Privacidade para criar sua conta.",
        },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
  }

  const clientIp = extractClientRateLimitKey(request.headers);
  const rateCheck = magicLinkRateLimiter.consume(email, clientIp);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: `Aguarde ${rateCheck.retryAfterSeconds}s antes de solicitar um novo e-mail de acesso.`,
        retryAfterSeconds: rateCheck.retryAfterSeconds,
      },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "retry-after": String(rateCheck.retryAfterSeconds),
        },
      },
    );
  }

  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase não configurado neste ambiente." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const canonicalOrigin = resolveCanonicalOrigin(request);
  const safeNext = safeRedirectPath(
    typeof body.next === "string" ? body.next : null,
    canonicalOrigin,
  );

  const callbackUrl = new URL("/auth/callback", canonicalOrigin);
  if (safeNext !== "/dashboard") {
    callbackUrl.searchParams.set("next", safeNext);
  }
  if (inviteToken) {
    callbackUrl.searchParams.set("invite", inviteToken);
  }

  if (intent === "signup") {
    const fullName = sanitizeOptionalLabel(body.fullName, 120);
    const organizationName = inviteToken
      ? null
      : sanitizeOptionalLabel(body.organizationName, 120);

    const metadata: Record<string, string> = {
      legal_terms_version: LEGAL_DOCUMENT_VERSIONS.termsOfUse,
      legal_privacy_version: LEGAL_DOCUMENT_VERSIONS.privacyPolicy,
      legal_accepted_at: new Date().toISOString(),
    };
    if (fullName) metadata.full_name = fullName;
    if (organizationName) metadata.organization_name = organizationName;
    if (inviteToken) metadata.invite_token = inviteToken;

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: callbackUrl.toString(),
        data: metadata,
      },
    });

    if (error) {
      const formatted = formatAuthError(error);
      const isRateLimited = formatted.startsWith("Muitas tentativas seguidas");
      return NextResponse.json(
        {
          error: isRateLimited
            ? formatted
            : "Não foi possível enviar o e-mail de acesso no momento. Tente novamente em instantes.",
        },
        { status: isRateLimited ? 429 : 502, headers: NO_STORE_HEADERS },
      );
    }
  } else {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: callbackUrl.toString(),
        ...(inviteToken ? { data: { invite_token: inviteToken } } : {}),
      },
    });

    // Proteção contra enumeração pública de contas: se o e-mail ainda não tiver
    // cadastro, não cria conta sem aceite dos Termos, mas devolve a mesma resposta 200.
    if (error && !isUserNotRegisteredOtpError(error)) {
      const formatted = formatAuthError(error);
      const isRateLimited = formatted.startsWith("Muitas tentativas seguidas");
      return NextResponse.json(
        {
          error: isRateLimited
            ? formatted
            : "Não foi possível enviar o e-mail de acesso no momento. Tente novamente em instantes.",
        },
        { status: isRateLimited ? 429 : 502, headers: NO_STORE_HEADERS },
      );
    }
  }

  return NextResponse.json(
    {
      ok: true,
      cooldownSeconds: rateCheck.retryAfterSeconds,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
