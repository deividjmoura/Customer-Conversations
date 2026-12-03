import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  resolveTrustedAuthOrigin,
  safeRedirectPath,
} from "@/lib/auth/safe-redirect";
import { normalizeInviteToken } from "@/lib/auth/email-validation";
import type { CallbackErrorCode } from "@/lib/auth/auth-error";

export const dynamic = "force-dynamic";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "email",
  "magiclink",
  "signup",
  "invite",
]);

function buildErrorRedirect(
  origin: string,
  code: CallbackErrorCode,
  next: string,
  inviteToken: string | null,
  forceSignup = false,
): NextResponse {
  const target = new URL(
    forceSignup || inviteToken ? "/cadastro" : "/login",
    origin,
  );
  target.searchParams.set("auth_error", code);
  if (next !== "/dashboard") {
    target.searchParams.set("next", next);
  }
  if (inviteToken) {
    target.searchParams.set("convite", inviteToken);
  }
  const response = NextResponse.redirect(target);
  response.headers.set("cache-control", "no-store");
  return response;
}

function classifyExchangeError(rawMessage: string): CallbackErrorCode {
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes("pkce") ||
    lower.includes("code verifier") ||
    lower.includes("bad_code_verifier")
  ) {
    return "same_browser_required";
  }
  if (
    lower.includes("expired") ||
    lower.includes("otp_expired") ||
    lower.includes("invalid") ||
    lower.includes("flow_state")
  ) {
    return "link_expired";
  }
  return "auth_failed";
}

function isValidProvisionResult(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  return (
    record.provisioned === true &&
    typeof record.organization_id === "string" &&
    record.organization_id.trim().length > 0 &&
    (record.role === "admin" || record.role === "member")
  );
}

export async function GET(request: NextRequest) {
  const origin = resolveTrustedAuthOrigin(request.url);
  if (!origin) {
    return NextResponse.json(
      {
        error:
          "URL pública de autenticação (NEXT_PUBLIC_SITE_URL com HTTPS) não configurada.",
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const errorParam = searchParams.get("error");
  const errorCodeParam = searchParams.get("error_code");
  const next = safeRedirectPath(searchParams.get("next"), origin);
  const inviteToken = normalizeInviteToken(searchParams.get("invite"));

  if (errorParam || errorCodeParam) {
    const normalizedErr = `${errorCodeParam ?? ""} ${errorParam ?? ""}`.toLowerCase();
    const mapped: CallbackErrorCode =
      normalizedErr.includes("otp_expired") || normalizedErr.includes("expired")
        ? "link_expired"
        : "auth_failed";
    return buildErrorRedirect(origin, mapped, next, inviteToken);
  }

  const supabase = await createClient();
  if (!supabase) {
    const response = NextResponse.redirect(new URL(next, origin));
    response.headers.set("cache-control", "no-store");
    return response;
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return buildErrorRedirect(
        origin,
        classifyExchangeError(error.message ?? ""),
        next,
        inviteToken,
      );
    }
  } else if (tokenHash && rawType && ALLOWED_OTP_TYPES.has(rawType as EmailOtpType)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: rawType as EmailOtpType,
    });
    if (error) {
      return buildErrorRedirect(
        origin,
        classifyExchangeError(error.message ?? ""),
        next,
        inviteToken,
      );
    }
  } else {
    return buildErrorRedirect(origin, "auth_failed", next, inviteToken);
  }

  // Confirma identidade e confirmação de e-mail no servidor antes de permitir sessão ativa.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !user.email_confirmed_at) {
    await supabase.auth.signOut();
    return buildErrorRedirect(origin, "auth_failed", next, inviteToken);
  }

  const { data: provisionData, error: provisionError } = await supabase.rpc(
    "provision_authenticated_account",
    {
      p_full_name: null,
      p_organization_name: null,
      p_invite_token: inviteToken,
    },
  );

  // Qualquer falha ou resposta incompleta no provisionamento NUNCA é tratada
  // como login bem-sucedido: a sessão é encerrada imediatamente.
  if (provisionError || !isValidProvisionResult(provisionData)) {
    const msg = (provisionError?.message ?? "").toLowerCase();
    await supabase.auth.signOut();

    if (msg.includes("invalid_or_expired_invitation")) {
      return buildErrorRedirect(origin, "invalid_invitation", next, null);
    }
    if (msg.includes("user_already_in_organization")) {
      return buildErrorRedirect(origin, "already_in_organization", next, null);
    }
    if (
      msg.includes("legal_consent_required") ||
      msg.includes("invalid_legal_document_version")
    ) {
      return buildErrorRedirect(
        origin,
        "legal_consent_required",
        next,
        inviteToken,
        true,
      );
    }
    if (msg.includes("email_not_confirmed")) {
      return buildErrorRedirect(origin, "auth_failed", next, inviteToken);
    }

    console.error("Account provisioning failed during auth callback.", {
      code: provisionError?.code ?? "invalid_provision_payload",
    });
    return buildErrorRedirect(origin, "provisioning_failed", next, null);
  }

  const response = NextResponse.redirect(new URL(next, origin));
  response.headers.set("cache-control", "no-store");
  return response;
}
