import { NextResponse, type NextRequest } from "next/server";
import { requireAdminRequest } from "@/lib/whatsapp/admin-guard";
import {
  callConnectionService,
  getServiceConfig,
  isConnectionId,
  normalizePhone,
} from "@/lib/whatsapp/connection-service";
import { LEGAL_DOCUMENT_VERSIONS } from "@/lib/legal/supplier";

export const dynamic = "force-dynamic";

/**
 * Cadastra/reutiliza a conexão do telefone informado e solicita o código de
 * pareamento ao serviço Baileys para ESSA conexão.
 *
 * Correção principal: antes, o ID vinha fixo de `WHATSAPP_CONNECTION_ID`, de
 * modo que um segundo número sobrescrevia o telefone da conexão do número
 * principal (que é a sessão já pareada). Agora:
 * - o registro é resolvido por telefone dentro da organização (reutiliza o ID
 *   existente, nunca duplica, nunca reescreve outro número);
 * - o pareamento é endereçado a `/connections/<id>/pairing`, com diretório de
 *   autenticação próprio no volume;
 * - erros específicos do serviço chegam à interface com código e mensagem.
 */
export async function POST(request: NextRequest) {
  const guard = await requireAdminRequest(request);
  if (!guard.ok) return guard.response;
  const { supabase } = guard;

  const { defaultConnectionId } = getServiceConfig();

  let body: {
    phone?: unknown;
    accountType?: unknown;
    connectionId?: unknown;
    forceReset?: unknown;
    consent?: unknown;
    displayName?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Informe o número do WhatsApp." }, { status: 400 });
  }

  const normalized = normalizePhone(String(body.phone ?? ""));
  if (!normalized.ok) {
    return NextResponse.json({ error: normalized.error }, { status: 400 });
  }
  const phone = normalized.phone;
  const accountType = body.accountType === "personal" ? "personal" : "business";
  const forceReset = body.forceReset === true;
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (displayName.length > 80) {
    return NextResponse.json(
      { error: "O nome da conexão deve ter no máximo 80 caracteres.", code: "invalid_connection_display_name" },
      { status: 400 },
    );
  }

  const consentObj =
    typeof body.consent === "object" && body.consent !== null
      ? (body.consent as { accountAuthorized?: unknown; baileysAcknowledged?: unknown })
      : null;
  if (
    !consentObj ||
    consentObj.accountAuthorized !== true ||
    consentObj.baileysAcknowledged !== true
  ) {
    return NextResponse.json(
      {
        error:
          "Confirme a titularidade/autorização do número e a ciência do Termo de Conexão WhatsApp antes de gerar o código.",
        code: "consent_required",
      },
      { status: 400 },
    );
  }

  const requestedConnectionId =
    typeof body.connectionId === "string" && body.connectionId.trim() ? body.connectionId.trim() : null;
  if (requestedConnectionId && !isConnectionId(requestedConnectionId)) {
    return NextResponse.json({ error: "Identificador de conexão inválido." }, { status: 400 });
  }

  let connectionId: string;
  if (requestedConnectionId) {
    // Reutiliza exatamente o registro selecionado; a RPC valida organização,
    // telefone e administrador, e preserva o vendedor existente.
    const { data, error } = await supabase.rpc("register_whatsapp_connection", {
      p_connection_id: requestedConnectionId,
      p_phone_number: `+${phone}`,
      p_account_type: accountType,
    });
    if (error) return registrationError(error.message ?? "");
    const returned = (data as { connection_id?: unknown } | null)?.connection_id;
    if (typeof returned !== "string" || !isConnectionId(returned)) {
      return NextResponse.json({ error: "Não foi possível cadastrar a conexão WhatsApp." }, { status: 500 });
    }
    connectionId = returned;
  } else {
    // Resolve por telefone: reutiliza o registro já existente do número
    // (inclusive com status `error`) e só cria quando realmente não existe.
    const { data, error } = await supabase.rpc("ensure_whatsapp_connection", {
      p_phone_number: `+${phone}`,
      p_account_type: accountType,
    });
    if (error) return registrationError(error.message ?? "");
    const returned = (data as { connection_id?: unknown } | null)?.connection_id;
    if (typeof returned !== "string" || !isConnectionId(returned)) {
      return NextResponse.json({ error: "Não foi possível registrar a conexão WhatsApp." }, { status: 500 });
    }
    connectionId = returned;
  }

  if (displayName) {
    const { error: renameError } = await supabase.rpc("rename_whatsapp_connection", {
      p_connection_id: connectionId,
      p_display_name: displayName,
    });
    if (renameError) {
      const message = renameError.message ?? "";
      if (message.includes("connection_not_found")) {
        return NextResponse.json({ error: "Conexão não encontrada nesta organização.", code: "connection_not_found" }, { status: 404 });
      }
      if (message.includes("connection_deleting")) {
        return NextResponse.json({ error: "Esta conexão está em exclusão e não pode ser renomeada.", code: "connection_deleting" }, { status: 409 });
      }
      console.error("WhatsApp connection display name could not be saved.", { code: message.slice(0, 80) });
      return NextResponse.json({ error: "Não foi possível salvar o nome da conexão.", code: "rename_failed" }, { status: 500 });
    }
  }

  const { error: consentError } = await supabase.rpc("record_legal_acceptance", {
    p_document_type: "whatsapp_connection_consent",
    p_document_version: LEGAL_DOCUMENT_VERSIONS.whatsappConnectionConsent,
    p_acceptance_scope: "whatsapp_pairing",
    p_whatsapp_connection_id: connectionId,
    p_metadata: {
      account_authorized: true,
      baileys_acknowledged: true,
      account_type: accountType,
    },
  });
  if (consentError) {
    if ((consentError.message ?? "").includes("connection_deleting")) {
      return NextResponse.json(
        {
          error:
            "Esta conexão está em exclusão definitiva pendente e não pode receber novo pareamento.",
          code: "connection_deleting",
        },
        { status: 409 },
      );
    }
    console.error("WhatsApp connection consent recording failed.", {
      code: (consentError.message ?? "").slice(0, 80),
    });
    return NextResponse.json(
      { error: "Não foi possível registrar o termo de consentimento da conexão." },
      { status: 500 },
    );
  }

  const isPrimaryConnection = Boolean(defaultConnectionId && connectionId === defaultConnectionId);
  const allowLegacyFallback = isPrimaryConnection;
  // Nunca aplicar `forceReset` na sessão principal (`WHATSAPP_CONNECTION_ID`).
  const effectiveForceReset = forceReset && !isPrimaryConnection;
  const pairingBody = effectiveForceReset ? { phone, forceReset: true } : { phone };

  let result = await callConnectionService(connectionId, "pairing", {
    body: pairingBody,
    timeoutMs: 45_000,
    allowLegacyFallback,
  });

  // Auto-recuperação apenas para sessão secundária não registrada quando `effectiveForceReset` está ativo:
  // nunca chama `/reset` (sessões registradas exigem redefinição explícita e confirmada pelo usuário)
  // e propaga qualquer erro HTTP retornado por `/reconnect`.
  if (!result.ok && effectiveForceReset && !result.unreachable) {
    if (result.code === "connection_disabled") {
      const reconnectResult = await callConnectionService(connectionId, "reconnect", {
        body: {},
        timeoutMs: 15_000,
        allowLegacyFallback,
      });
      if (!reconnectResult.ok) {
        result = reconnectResult;
      } else {
        result = await callConnectionService(connectionId, "pairing", {
          body: pairingBody,
          timeoutMs: 45_000,
          allowLegacyFallback,
        });
      }
    } else if (result.code === "socket_not_ready" || result.code === "pairing_request_failed") {
      await new Promise((resolve) => setTimeout(resolve, 1_200));
      result = await callConnectionService(connectionId, "pairing", {
        body: pairingBody,
        timeoutMs: 45_000,
        allowLegacyFallback,
      });
    }
  }

  if (!result.ok) {
    console.warn("WhatsApp pairing service rejected the request.", { code: result.code });
    return NextResponse.json(
      { error: result.error, code: result.code, connectionId },
      { status: result.status },
    );
  }

  const code = result.data.code;
  if (typeof code !== "string" || !code) {
    return NextResponse.json(
      {
        error: "O serviço não devolveu um código de pareamento. Tente gerar novamente em alguns segundos.",
        code: "pairing_code_missing",
        connectionId,
      },
      { status: 502 },
    );
  }

  const rawExpires = result.data.expiresInSeconds;
  const expiresInSeconds =
    typeof rawExpires === "number" && Number.isFinite(rawExpires) ? Math.max(1, Math.floor(rawExpires)) : 60;

  return NextResponse.json(
    { code, expiresInSeconds, connectionId, reused: result.data.reused === true },
    { headers: { "cache-control": "no-store" } },
  );
}

function registrationError(message: string) {
  if (message.includes("phone_already_registered")) {
    return NextResponse.json(
      { error: "Este número já está cadastrado. Selecione a conexão existente para tentar o pareamento novamente." },
      { status: 409 },
    );
  }
  if (message.includes("phone_reassignment_not_allowed")) {
    return NextResponse.json(
      {
        error:
          "Esta conexão já pertence a outro número. Selecione a conexão correta ou cadastre o novo número como outra conexão.",
      },
      { status: 409 },
    );
  }
  if (message.includes("invalid_account_type") || message.includes("invalid_connection_details")) {
    return NextResponse.json(
      { error: "Informe um número e um tipo de conta válidos." },
      { status: 400 },
    );
  }
  if (message.includes("connection_id_conflict")) {
    return NextResponse.json(
      { error: "A conexão selecionada pertence a outro número. Selecione a conexão correta ou remova o número do formulário." },
      { status: 409 },
    );
  }
  if (message.includes("connection_deleting")) {
    return NextResponse.json(
      {
        error:
          "Esta conexão está em exclusão definitiva pendente e não pode receber novo pareamento.",
        code: "connection_deleting",
      },
      { status: 409 },
    );
  }
  if (message.includes("admin_required") || message.includes("not_authenticated")) {
    return NextResponse.json({ error: "Somente administradores podem conectar o WhatsApp." }, { status: 403 });
  }
  console.error("WhatsApp connection registration failed.", { code: message.slice(0, 80) });
  return NextResponse.json({ error: "Não foi possível cadastrar a conexão WhatsApp." }, { status: 500 });
}
