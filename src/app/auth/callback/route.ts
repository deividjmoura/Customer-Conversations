import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/auth/safe-redirect";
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
): NextResponse {
  const target = new URL(inviteToken ? "/cadastro" : "/login", origin);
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

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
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

  // Valida identidade autenticada no servidor e garante o provisionamento
  // pós-confirmação (ou associação ao convite) de forma transacional e idempotente.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return buildErrorRedirect(origin, "auth_failed", next, inviteToken);
  }

  const { error: provisionError } = await supabase.rpc(
    "provision_authenticated_account",
    {
      p_full_name: null,
      p_organization_name: null,
      p_invite_token: inviteToken,
    },
  );

  if (provisionError) {
    const msg = (provisionError.message ?? "").toLowerCase();
    if (msg.includes("invalid_or_expired_invitation")) {
      await supabase.auth.signOut();
      return buildErrorRedirect(origin, "invalid_invitation", next, null);
    }
    if (msg.includes("email_not_confirmed")) {
      await supabase.auth.signOut();
      return buildErrorRedirect(origin, "auth_failed", next, inviteToken);
    }
    // `user_already_in_organization`: preserva a sessão na organização original do usuário
    // sem criar vínculo duplicado.
  }

  const response = NextResponse.redirect(new URL(next, origin));
  response.headers.set("cache-control", "no-store");
  return response;
}
