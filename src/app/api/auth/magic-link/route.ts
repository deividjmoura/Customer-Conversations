import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/http/request-guards";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  resolveTrustedAuthOrigin,
  safeRedirectPath,
} from "@/lib/auth/safe-redirect";
import {
  formatAuthError,
  isUserNotRegisteredOtpError,
} from "@/lib/auth/auth-error";
import {
  normalizeAndValidateEmail,
  normalizeInviteToken,
  sanitizeOptionalLabel,
} from "@/lib/auth/email-validation";
import { consumeMagicLinkRateLimit } from "@/lib/auth/rate-limit";
import { LEGAL_DOCUMENT_VERSIONS } from "@/lib/legal/supplier";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;
const RATE_LIMIT_UNAVAILABLE_SECONDS = 30;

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

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function rateLimitUnavailableResponse(retryAfterSeconds = RATE_LIMIT_UNAVAILABLE_SECONDS) {
  return NextResponse.json(
    {
      error:
        "Controle de segurança temporariamente indisponível. Aguarde alguns instantes e tente novamente.",
      code: "rate_limit_unavailable",
      retryAfterSeconds,
    },
    {
      status: 503,
      headers: {
        ...NO_STORE_HEADERS,
        "retry-after": String(retryAfterSeconds),
      },
    },
  );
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

  const canonicalOrigin = resolveTrustedAuthOrigin(request.url);
  if (!canonicalOrigin) {
    return NextResponse.json(
      {
        error:
          "URL pública de autenticação (NEXT_PUBLIC_SITE_URL com HTTPS) não configurada.",
      },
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

  // O cliente administrativo (service_role) existe somente no servidor e é
  // utilizado aqui EXCLUSIVAMENTE para chamar `public.consume_auth_rate_limit`.
  const adminSupabase = createAdminClient();
  if (!adminSupabase) {
    console.error("Auth rate limit: SUPABASE_SERVICE_ROLE_KEY ausente no servidor.");
    return rateLimitUnavailableResponse();
  }

  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase não configurado neste ambiente." },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const rateCheck = await consumeMagicLinkRateLimit(
    adminSupabase,
    email,
    request.headers,
  );
  if (rateCheck.status === "unavailable") {
    return rateLimitUnavailableResponse(rateCheck.retryAfterSeconds);
  }
  if (rateCheck.status === "limited") {
    console.warn("Auth magic-link request rate-limited.", {
      reason: rateCheck.reason,
      retryAfterSeconds: rateCheck.retryAfterSeconds,
    });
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

    // Nunca armazena token de convite em texto aberto nem aceita organization_id/role do cliente.
    // O banco valida obrigatoriamente accepted_terms, accepted_privacy e as versões vigentes.
    const metadata: Record<string, string | boolean> = {
      accepted_terms: true,
      accepted_privacy: true,
      legal_terms_version: LEGAL_DOCUMENT_VERSIONS.termsOfUse,
      legal_privacy_version: LEGAL_DOCUMENT_VERSIONS.privacyPolicy,
      legal_accepted_at: new Date().toISOString(),
      invite_token_hash: inviteToken ? sha256Hex(inviteToken) : "",
    };
    if (fullName) metadata.full_name = fullName;
    if (organizationName) metadata.organization_name = organizationName;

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
      const providerRateLimited = error.code === "over_email_send_rate_limit";
      const isRateLimited = providerRateLimited || formatted.startsWith("Muitas tentativas seguidas");
      console.warn("Supabase Auth email send rejected.", {
        status: error.status ?? null,
        code: error.code ?? null,
      });
      return NextResponse.json(
        {
          error: providerRateLimited
            ? "O Supabase atingiu o limite de envio de e-mails do projeto. Verifique se o SMTP personalizado está ativo e ajuste a cota em Authentication → Rate Limits."
            : isRateLimited
              ? formatted
              : "Não foi possível enviar o e-mail de acesso no momento. Tente novamente em instantes.",
        },
        {
          status: isRateLimited ? 429 : 502,
          headers: {
            ...NO_STORE_HEADERS,
            ...(!providerRateLimited && isRateLimited ? { "retry-after": "60" } : {}),
          },
        },
      );
    }
  } else {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: callbackUrl.toString(),
        ...(inviteToken
          ? { data: { invite_token_hash: sha256Hex(inviteToken) } }
          : {}),
      },
    });

    // Proteção contra enumeração pública de contas: se o e-mail ainda não tiver
    // cadastro, não cria conta sem aceite dos Termos, mas devolve a mesma resposta 200.
    if (error && !isUserNotRegisteredOtpError(error)) {
      const formatted = formatAuthError(error);
      const providerRateLimited = error.code === "over_email_send_rate_limit";
      const isRateLimited = providerRateLimited || formatted.startsWith("Muitas tentativas seguidas");
      console.warn("Supabase Auth email send rejected.", {
        status: error.status ?? null,
        code: error.code ?? null,
      });
      return NextResponse.json(
        {
          error: providerRateLimited
            ? "O Supabase atingiu o limite de envio de e-mails do projeto. Verifique se o SMTP personalizado está ativo e ajuste a cota em Authentication → Rate Limits."
            : isRateLimited
              ? formatted
              : "Não foi possível enviar o e-mail de acesso no momento. Tente novamente em instantes.",
        },
        {
          status: isRateLimited ? 429 : 502,
          headers: {
            ...NO_STORE_HEADERS,
            ...(!providerRateLimited && isRateLimited ? { "retry-after": "60" } : {}),
          },
        },
      );
    }
  }

  return NextResponse.json(
    {
      ok: true,
      cooldownSeconds: rateCheck.cooldownSeconds,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
