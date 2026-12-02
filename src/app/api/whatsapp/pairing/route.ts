import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  // Reject cross-site form submissions before touching the authenticated session.
  const expectedOrigin = new URL(getSiteUrl()).origin;
  const requestOrigin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  let suppliedOrigin: string | null = requestOrigin;
  try {
    if (!suppliedOrigin && referer) suppliedOrigin = new URL(referer).origin;
  } catch {
    suppliedOrigin = null;
  }
  if (!suppliedOrigin || suppliedOrigin !== expectedOrigin) {
    return NextResponse.json({ error: "Origem da solicitação não autorizada." }, { status: 403 });
  }

  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para conectar o WhatsApp." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, organization_id")
    .eq("id", user.id)
    .single();
  if (profile?.role !== "admin") {
    return NextResponse.json({ error: "Somente administradores podem conectar o WhatsApp." }, { status: 403 });
  }

  const serviceUrl = process.env.WHATSAPP_SERVICE_URL?.replace(/\/$/, "");
  const serviceToken = process.env.WHATSAPP_SERVICE_TOKEN;
  if (!serviceUrl || !serviceToken) {
    return NextResponse.json({ error: "O serviço de conexão ainda não está configurado." }, { status: 503 });
  }

  let phone: string;
  let accountType: "personal" | "business";
  try {
    const body = await request.json();
    const rawPhone = String(body.phone || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    // A leading + means the user supplied an international country code.
    // Without +, 10/11 digits are treated as a Brazilian local number.
    phone = rawPhone.startsWith("+")
      ? digits
      : digits.length === 10 || digits.length === 11
        ? `55${digits}`
        : digits;
    accountType = body.accountType === "personal" ? "personal" : "business";
    if (
      !/^\d{10,15}$/.test(phone) ||
      !/^[1-9]/.test(phone) ||
      (!rawPhone.startsWith("+") && digits.length < 10)
    ) {
      return NextResponse.json(
        { error: "Informe um número válido, com DDD e código do país quando necessário." },
        { status: 400 },
      );
    }
  } catch {
    return NextResponse.json({ error: "Informe o número do WhatsApp." }, { status: 400 });
  }

  const { data: existingConnection, error: lookupError } = await supabase
    .from("whatsapp_connections")
    .select("id, connection_status")
    .eq("organization_id", profile.organization_id)
    .eq("phone_number", `+${phone}`)
    .maybeSingle();

  if (lookupError) {
    console.error("WhatsApp connection lookup failed:", lookupError.code);
    return NextResponse.json({ error: "Não foi possível verificar as conexões existentes." }, { status: 500 });
  }

  // Reuse an existing row for the same phone; otherwise create a stable new
  // connection ID. The database RPC remains the authority for tenant/admin
  // validation and global phone uniqueness.
  const connectionId = existingConnection?.id ?? randomUUID();

  if (!existingConnection) {
    const { error: registrationError } = await supabase.rpc("register_whatsapp_connection", {
      p_connection_id: connectionId,
      p_phone_number: `+${phone}`,
      p_account_type: accountType,
    });
    if (registrationError) {
      const message = registrationError.message || "";
      if (message.includes("phone_already_registered") || message.includes("connection_id_conflict")) {
        return NextResponse.json({ error: "Este número já está cadastrado em outra conexão. Reutilize a conexão existente." }, { status: 409 });
      }
      console.error("WhatsApp connection registration failed:", registrationError.code);
      return NextResponse.json({ error: "Não foi possível cadastrar a conexão WhatsApp." }, { status: 500 });
    }
  }

  try {
    const response = await fetch(`${serviceUrl}/pairing`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ connectionId, phone }),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    const responseText = await response.text();
    let result: { code?: unknown; error?: unknown; message?: unknown; expiresInSeconds?: unknown } = {};
    try {
      const parsed: unknown = responseText ? JSON.parse(responseText) : {};
      if (typeof parsed === "string") result = { error: parsed };
      else if (parsed && typeof parsed === "object") {
        result = parsed as typeof result;
      }
    } catch {
      result = { error: responseText.trim() };
    }
    if (!response.ok) {
      console.warn("WhatsApp pairing service rejected the request.");
      if (response.status === 503) {
        return NextResponse.json({
          error: "A conexão foi registrada, mas o serviço WhatsApp está indisponível. Tente novamente com o mesmo número; não cadastre outra conexão.",
        }, { status: 503 });
      }
      const serviceError = typeof result.error === "string" && result.error.trim()
        ? result.error
        : typeof result.message === "string" && result.message.trim()
          ? result.message
          : "O serviço WhatsApp recusou a solicitação.";
      return NextResponse.json({ error: serviceError }, { status: response.status });
    }
    if (typeof result.code !== "string" || !result.code) {
      return NextResponse.json({ error: "O serviço não gerou o código de pareamento." }, { status: 502 });
    }
    const expiresInSeconds = typeof result.expiresInSeconds === "number" && Number.isFinite(result.expiresInSeconds)
      ? Math.max(1, Math.floor(result.expiresInSeconds))
      : 60;
    return NextResponse.json(
      { code: result.code, expiresInSeconds },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    console.warn("WhatsApp pairing service is unavailable; connection registration was preserved.");
    return NextResponse.json({ error: "A conexão foi registrada, mas o serviço WhatsApp está indisponível. Tente novamente com o mesmo número; não cadastre outra conexão." }, { status: 502 });
  }
}
