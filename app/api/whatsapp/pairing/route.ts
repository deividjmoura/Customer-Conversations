import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase não configurado." }, { status: 503 });

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login para conectar o WhatsApp." }, { status: 401 });

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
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
  try {
    const body = await request.json();
    phone = String(body.phone || "").replace(/\D/g, "");
  } catch {
    return NextResponse.json({ error: "Informe o número do WhatsApp." }, { status: 400 });
  }
  if (!/^\d{10,15}$/.test(phone)) {
    return NextResponse.json({ error: "Informe o número com código do país e DDD." }, { status: 400 });
  }

  try {
    const response = await fetch(`${serviceUrl}/pairing`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ phone }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      return NextResponse.json(
        { error: typeof result.error === "string" ? result.error : "Não foi possível gerar o código." },
        { status: response.status },
      );
    }
    if (typeof result.code !== "string" || !result.code) {
      return NextResponse.json({ error: "O serviço não retornou um código válido." }, { status: 502 });
    }
    return NextResponse.json({ code: result.code }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Não foi possível alcançar o serviço WhatsApp no Railway." }, { status: 502 });
  }
}
