import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseRpc } from "./supabase.js";

const CONFIG = {
  supabaseUrl: "https://example.supabase.co",
  serviceRoleKey: "service-role",
  connectionId: "11111111-1111-4111-8111-111111111111",
};

const EVENT = {
  external_message_id: "abc",
  direction: "inbound",
  message_type: "text",
  content: "oi",
  customer_phone: "+5547990001111",
  customer_name: "Cliente",
  sender_name: "Cliente",
  chat_jid: "5547990001111@s.whatsapp.net",
  chat_type: "direct",
  chat_name: null,
  sender_jid: "5547990001111@s.whatsapp.net",
  sent_at: "2026-01-01T10:00:00Z",
  media_mime_type: null,
  media_filename: null,
  media_size_bytes: null,
  source: "live",
};

function stubFetch(handler) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const parsed = {
      url: String(url),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : {},
      init,
    };
    calls.push(parsed);
    return handler(parsed);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function jsonResponse(value, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => value,
  };
}

test("usa a RPC v3 e envia identidade do chat e origem da mensagem", async () => {
  const stub = stubFetch(() => jsonResponse({ message_id: "m1" }));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.ingest(CONFIG.connectionId, { ...EVENT, source: "history" });
    assert.equal(result.message_id, "m1");
    assert.match(stub.calls[0].url, /ingest_baileys_message_v3$/);
    assert.equal(stub.calls[0].body.p_source, "history");
    assert.equal(stub.calls[0].body.p_chat_type, "direct");
    assert.equal(stub.calls[0].body.p_chat_jid, "5547990001111@s.whatsapp.net");
    assert.equal(stub.calls[0].body.p_connection_id, CONFIG.connectionId);
  } finally {
    stub.restore();
  }
});

test("faz fallback para a RPC v2 quando a migration 0031 ainda não foi aplicada", async () => {
  const stub = stubFetch(({ url }) =>
    /ingest_baileys_message_v3$/.test(url) ? jsonResponse({}, 404) : jsonResponse({ message_id: "m2" }),
  );
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.ingest(CONFIG.connectionId, EVENT);
    assert.equal(result.message_id, "m2");
    assert.equal(stub.calls.length, 2);
    assert.match(stub.calls[1].url, /ingest_baileys_message_v2$/);
    assert.equal(stub.calls[1].body.p_source, "live");
    assert.equal(stub.calls[1].body.p_chat_type, undefined);
  } finally {
    stub.restore();
  }
});

test("não faz fallback e não descarta grupos quando a RPC v3 ainda não existe", async () => {
  const stub = stubFetch(() => jsonResponse({ message: "not found" }, 404));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(
      () => rpc.ingest(CONFIG.connectionId, {
        ...EVENT,
        customer_phone: null,
        chat_jid: "120363012345678901@g.us",
        chat_type: "group",
        chat_name: "Equipe",
      }),
      (error) => error.status === 404,
    );
    assert.equal(stub.calls.length, 1);
    assert.match(stub.calls[0].url, /ingest_baileys_message_v3$/);
  } finally {
    stub.restore();
  }
});

test("reensaya erros transientes com backoff até obter sucesso", async () => {
  let calls = 0;
  const stub = stubFetch(() => {
    calls += 1;
    if (calls < 3) return jsonResponse({ message: "transient" }, 503);
    return jsonResponse({ message_id: "ok-1", conversation_id: "conv-1" });
  });
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.ingest(CONFIG.connectionId, EVENT);
    assert.equal(result.message_id, "ok-1");
    assert.equal(stub.calls.length, 3, "deve reensayar até obter sucesso");
  } finally {
    stub.restore();
  }
});

test("não engole outros erros do Supabase nem vaza corpo de erro", async () => {
  const stub = stubFetch(() => jsonResponse({ message: "segredo" }, 500));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(
      () => rpc.ingest(CONFIG.connectionId, EVENT),
      (error) => error.status === 500 && !error.message.includes("segredo"),
    );
    // Erro 500 é transiente: é reensayado com backoff e nunca cai para a v1.
    assert.ok(stub.calls.length > 1, "erro 500 deve ser reensayado, não cair para a v1");
    assert.ok(!stub.calls.some((c) => c.url.includes("/ingest_baileys_message/")), "não deve cair para a v1");
  } finally {
    stub.restore();
  }
});

test("persiste metadados de perfil do cliente com RPC escopada por conexão", async () => {
  const stub = stubFetch(() => jsonResponse(true));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.syncCustomerProfile(CONFIG.connectionId, {
      phone: "+5547990001111",
      name: "Cliente WhatsApp",
      avatarUrl: "https://pps.whatsapp.net/profile.jpg",
    });
    assert.equal(result, true);
    assert.match(stub.calls[0].url, /sync_baileys_customer_profile$/);
    assert.deepEqual(stub.calls[0].body, {
      p_connection_id: CONFIG.connectionId,
      p_customer_phone: "+5547990001111",
      p_customer_name: "Cliente WhatsApp",
      p_avatar_url: "https://pps.whatsapp.net/profile.jpg",
    });
  } finally {
    stub.restore();
  }
});

test("usa a chave de serviço nas chamadas ao inventário de conexões", async () => {
  const stub = stubFetch(() =>
    jsonResponse([
      { id: "connection-a", phone_number: "+5547996162721", account_type: "business", connection_status: "connected" },
      { id: "connection-b", phone_number: "+5547996162722", account_type: "personal", connection_status: "pending" },
    ]),
  );
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const rows = await rpc.listConnections();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].id, "connection-a");
    assert.match(stub.calls[0].url, /list_baileys_connections$/);
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
    assert.deepEqual(stub.calls[0].body, {});
  } finally {
    stub.restore();
  }
});

test("escopo obrigatório: ingestão e status sempre recebem o connection id explícito", async () => {
  const stub = stubFetch(() => jsonResponse({}));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await rpc.ingest("203311c6-34d2-49d0-a2f7-b8cd9b22f632", EVENT);
    await rpc.setStatus("203311c6-34d2-49d0-a2f7-b8cd9b22f632", "connected");

    assert.equal(JSON.parse(stub.calls[0].init.body).p_connection_id, "203311c6-34d2-49d0-a2f7-b8cd9b22f632");
    assert.equal(JSON.parse(stub.calls[1].init.body).p_connection_id, "203311c6-34d2-49d0-a2f7-b8cd9b22f632");
    assert.equal(JSON.parse(stub.calls[1].init.body).p_status, "connected");
    // A assinatura nova é (connectionId, status): nenhuma chamada pode herdar
    // o connection id configurado quando um ID explícito é obrigatório.
    assert.notEqual(
      JSON.parse(stub.calls[0].init.body).p_connection_id,
      CONFIG.connectionId,
    );
  } finally {
    stub.restore();
  }
});


test("exclusão de cadastro usa RPC service_role com conexão e telefone explícitos", async () => {
  const stub = stubFetch(() => jsonResponse({ connection_id: "connection-b", deleted: true }));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.deleteUnpairedConnection("203311c6-34d2-49d0-a2f7-b8cd9b22f632", "+5547992209877");
    assert.equal(result.deleted, true);
    assert.match(stub.calls[0].url, /delete_unpaired_whatsapp_connection$/);
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
    assert.deepEqual(stub.calls[0].body, {
      p_connection_id: "203311c6-34d2-49d0-a2f7-b8cd9b22f632",
      p_expected_phone: "+5547992209877",
    });
  } finally {
    stub.restore();
  }
});


test("envia mídia para bucket privado e associa o objeto à mensagem", async () => {
  const stub = stubFetch(() => jsonResponse({ ok: true }));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.uploadMedia(
      CONFIG.connectionId,
      "MSG:123",
      Buffer.from("fake-image-bytes"),
      { mimeType: "image/jpeg", filename: "foto.jpg", isGif: false, chatJid: "120363012345678901@g.us" },
    );
    assert.match(result.storagePath, new RegExp(`^${CONFIG.connectionId}/`));
    assert.match(stub.calls[0].url, /\/storage\/v1\/object\/whatsapp-media\//);
    assert.equal(stub.calls[0].init.method, "POST");
    assert.equal(stub.calls[0].init.headers["Content-Type"], "image/jpeg");
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
    assert.match(stub.calls[1].url, /attach_baileys_message_media_v2$/);
    assert.equal(stub.calls[1].body.p_status, "ready");
    assert.equal(stub.calls[1].body.p_storage_path, result.storagePath);
    assert.equal(stub.calls[1].body.p_external_message_id, "MSG:123");
    assert.equal(stub.calls[1].body.p_chat_jid, "120363012345678901@g.us");
  } finally {
    stub.restore();
  }
});

test("recusa MIME de mídia não permitido antes de enviar ao Storage", async () => {
  const stub = stubFetch(() => jsonResponse({}));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(
      () => rpc.uploadMedia(CONFIG.connectionId, "MSG:124", Buffer.from("bytes"), {
        mimeType: "application/x-executable",
        filename: "payload.bin",
      }),
      /unsupported_media_type/,
    );
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});


test("sincroniza nomes de contatos pela RPC escopada à conexão", async () => {
  const stub = stubFetch(() => jsonResponse(2));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const updated = await rpc.syncContactNames(CONFIG.connectionId, [
      { phone_number: "+5547990001111", display_name: "Contato A" },
      { phone_number: "+5547990002222", display_name: "Contato B" },
      { phone_number: "telefone-inválido", display_name: "Ignorado" },
      { phone_number: "+5547990003333", display_name: "   " },
    ]);
    assert.equal(updated, 2);
    assert.match(stub.calls[0].url, /sync_baileys_contact_names$/);
    assert.deepEqual(stub.calls[0].body, {
      p_connection_id: CONFIG.connectionId,
      p_contacts: [
        { phone_number: "+5547990001111", display_name: "Contato A" },
        { phone_number: "+5547990002222", display_name: "Contato B" },
      ],
    });
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
  } finally {
    stub.restore();
  }
});

test("não chama a RPC de nomes quando não há contato válido", async () => {
  const stub = stubFetch(() => jsonResponse(0));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const updated = await rpc.syncContactNames(CONFIG.connectionId, [
      { phone_number: "inválido", display_name: "Contato" },
      { phone_number: "+5547990001111", display_name: "" },
    ]);
    assert.equal(updated, 0);
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

test("RPC preserva apenas SQLSTATE/código/detalhe allowlisted, nunca corpo sensível", async () => {
  const stub = stubFetch(() => jsonResponse({ code: "22023", message: "invalid_message", details: '{"reason":"invalid_chat_jid","secret":"private-key"}', hint: "private-phone" }, 400));
  try {
    await assert.rejects(createSupabaseRpc(CONFIG).ingest(CONFIG.connectionId, EVENT), (error) => {
      assert.equal(error.sqlstate, "22023");
      assert.equal(error.code, "invalid_message");
      assert.equal(error.reason, "invalid_chat_jid");
      assert.equal(error.status, 400);
      assert.doesNotMatch(JSON.stringify(error), /private-key|private-phone/);
      return true;
    });
  } finally { stub.restore(); }
});

test("faz upload de documentos preservando attach_baileys_message_media_v2 e chatJid", async () => {
  const stub = stubFetch(() => jsonResponse(true));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const result = await rpc.uploadMedia(
      CONFIG.connectionId,
      "DOC-MSG-1",
      Buffer.from("%PDF-1.7\nproposta"),
      {
        mimeType: "application/pdf",
        filename: "proposta.pdf",
        chatJid: "5547999999999@s.whatsapp.net",
      },
    );
    assert.match(result.storagePath, new RegExp(`^${CONFIG.connectionId}/[A-Za-z0-9_-]+\\.pdf$`));
    assert.equal(stub.calls.length, 2);
    assert.match(stub.calls[0].url, /\/storage\/v1\/object\/whatsapp-media\//);
    assert.match(stub.calls[1].url, /attach_baileys_message_media_v2$/);
    assert.equal(stub.calls[1].body.p_chat_jid, "5547999999999@s.whatsapp.net");
    assert.equal(stub.calls[1].body.p_media_mime_type, "application/pdf");
    assert.equal(stub.calls[1].body.p_media_filename, "proposta.pdf");
  } finally {
    stub.restore();
  }
});

test("encapsula RPCs de idempotência de mídia/texto, encaminhamento e limpeza de órfãos", async () => {
  const stub = stubFetch(() => jsonResponse({ claimed: true, status: "pending" }));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await rpc.claimOutboundMediaRequest(CONFIG.connectionId, "22222222-2222-4222-8222-222222222222", "a".repeat(64));
    await rpc.completeOutboundMediaRequest(CONFIG.connectionId, "22222222-2222-4222-8222-222222222222", "MSG-1", true);
    await rpc.claimOutboundTextRequest(CONFIG.connectionId, "33333333-3333-4333-8333-333333333333", "b".repeat(64));
    await rpc.completeOutboundTextRequest(CONFIG.connectionId, "33333333-3333-4333-8333-333333333333", "MSG-2");
    await rpc.markMessageForwarded(
      CONFIG.connectionId,
      "5547999999999@s.whatsapp.net",
      "MSG-2",
      "44444444-4444-4444-8444-444444444444",
    );
    assert.match(stub.calls[0].url, /claim_whatsapp_outbound_media_request$/);
    assert.match(stub.calls[1].url, /complete_whatsapp_outbound_media_request$/);
    assert.match(stub.calls[2].url, /claim_whatsapp_outbound_text_request$/);
    assert.match(stub.calls[3].url, /complete_whatsapp_outbound_text_request$/);
    assert.match(stub.calls[4].url, /mark_baileys_message_forwarded$/);
    assert.deepEqual(stub.calls[4].body, {
      p_connection_id: CONFIG.connectionId,
      p_chat_jid: "5547999999999@s.whatsapp.net",
      p_external_message_id: "MSG-2",
      p_forwarded_from_message_id: "44444444-4444-4444-8444-444444444444",
    });

    // Rejeita paths inválidos antes de tocar o Storage
    const rejected = await rpc.deleteMediaObject("../escape/file.pdf");
    assert.equal(rejected, false);
    assert.equal(stub.calls.length, 5);
  } finally {
    stub.restore();
  }
});


test("preserva status HTTP e código seguro quando Storage rejeita upload definitivamente", async () => {
  const stub = stubFetch(() => jsonResponse({ message: "private storage response" }, 413));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(
      () => rpc.uploadMedia(
        CONFIG.connectionId,
        "MSG-413",
        Buffer.from("large"),
        { mimeType: "image/jpeg", filename: "foto.jpg" },
      ),
      (error) => error.code === "media_upload_failed"
        && error.status === 413
        && !error.message.includes("private storage response"),
    );
    assert.equal(stub.calls.length, 1, "não deve chamar RPC de vínculo depois de o Storage rejeitar");
  } finally {
    stub.restore();
  }
});

const PURGE_TARGET = "203311c6-34d2-49d0-a2f7-b8cd9b22f632";
const PURGE_OTHER = "304411d7-45e3-49e4-8af5-a90cd0e3f743";

test("purga: erro de bloqueio vira código estável com relatório só de contagens e sem retry", async () => {
  const report = { blockers: ["unattributed_history"], unattributed_messages: 2 };
  const stub = stubFetch(() => jsonResponse({ code: "55000", message: "purge_blocked", details: JSON.stringify(report) }, 400));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(() => rpc.purgeConnectionData(PURGE_TARGET, "+5547992209877"), (error) => {
      assert.equal(error.code, "purge_blocked");
      assert.equal(error.sqlstate, "55000");
      assert.deepEqual(error.report, report);
      return true;
    });
    assert.equal(stub.calls.length, 1, "erro de validação não é reensaiado");
    assert.match(stub.calls[0].url, /purge_whatsapp_connection_data$/);
    assert.deepEqual(stub.calls[0].body, { p_connection_id: PURGE_TARGET, p_expected_phone: "+5547992209877" });
  } finally {
    stub.restore();
  }
});

test("purga: mensagem desconhecida não é confundida com sucesso", async () => {
  const stub = stubFetch(() => jsonResponse({ message: "something else" }, 400));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(() => rpc.getConnectionPurgeState(PURGE_TARGET), (error) => error.code === "purge_rpc_failed");
  } finally {
    stub.restore();
  }
});

test("Storage: remoção em lote recusa qualquer caminho fora do prefixo antes da chamada", async () => {
  const stub = stubFetch(() => jsonResponse([]));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    for (const bad of [`${PURGE_OTHER}/a.jpg`, `${PURGE_TARGET}/../${PURGE_OTHER}/a.jpg`, `${PURGE_TARGET}`, "a.jpg"]) {
      await assert.rejects(() => rpc.deleteConnectionMediaObjects(PURGE_TARGET, [`${PURGE_TARGET}/ok.jpg`, bad]), /media_path_out_of_scope/);
    }
    assert.equal(stub.calls.length, 0, "nenhum lote parcialmente inválido chega ao Storage");
    assert.equal(await rpc.deleteConnectionMediaObjects(PURGE_TARGET, []), 0);
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});

test("Storage: remoção usa a API remove do bucket privado e falha explicitamente", async () => {
  let status = 200;
  const stub = stubFetch(() => (status === 200 ? jsonResponse([{ name: "x" }, { name: "y" }]) : jsonResponse({}, status)));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    const paths = [`${PURGE_TARGET}/a.jpg`, `${PURGE_TARGET}/b.ogg`];
    assert.equal(await rpc.deleteConnectionMediaObjects(PURGE_TARGET, paths), 2);
    assert.equal(stub.calls[0].url, "https://example.supabase.co/storage/v1/object/whatsapp-media");
    assert.equal(stub.calls[0].init.method, "DELETE");
    assert.deepEqual(stub.calls[0].body, { prefixes: paths });
    status = 500;
    await assert.rejects(() => rpc.deleteConnectionMediaObjects(PURGE_TARGET, paths), (error) => error.code === "media_purge_delete_failed" && error.status === 500);
  } finally {
    stub.restore();
  }
});

test("purga: registra a principal via RPC service_role e mapeia a recusa de principal protegida", async () => {
  let status = 200;
  const stub = stubFetch(() => (status === 200
    ? jsonResponse({ connection_id: PURGE_TARGET, protected: true })
    : jsonResponse({ code: "42501", message: "primary_connection_protected" }, 403)));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    assert.deepEqual(await rpc.protectPrimaryConnection(PURGE_TARGET), { connection_id: PURGE_TARGET, protected: true });
    assert.match(stub.calls[0].url, /protect_whatsapp_primary_connection$/);
    assert.deepEqual(stub.calls[0].body, { p_connection_id: PURGE_TARGET });
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
    status = 403;
    await assert.rejects(() => rpc.purgeConnectionData(PURGE_TARGET, "+5547992209877"), (error) => error.code === "primary_connection_protected");
  } finally {
    stub.restore();
  }
});


test("persiste status de entrega via REST escopado e sem regredir estados mais novos", async () => {
  const stub = stubFetch(({ init }) => {
    if (init.method === "PATCH") return jsonResponse([{ id: "message-1", status: "delivered" }]);
    return jsonResponse([]);
  });
  try {
    const rpc = createSupabaseRpc(CONFIG);
    assert.equal(await rpc.updateMessageStatus(CONFIG.connectionId, "MSG:1", "delivered"), true);
    const patch = new URL(stub.calls[0].url);
    assert.equal(patch.pathname, "/rest/v1/messages");
    assert.equal(patch.searchParams.get("origin_connection_id"), `eq.${CONFIG.connectionId}`);
    assert.equal(patch.searchParams.get("external_message_id"), "eq.MSG:1");
    assert.equal(patch.searchParams.get("direction"), "eq.outbound");
    assert.match(patch.searchParams.get("or"), /status\.is\.null/);
    assert.match(patch.searchParams.get("or"), /status\.eq\.failed/);
    assert.deepEqual(stub.calls[0].body, { status: "delivered" });
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
    assert.equal(stub.calls[0].init.headers.Prefer, "return=representation");
  } finally {
    stub.restore();
  }
});

test("reconhece status já mais avançado sem sobrescrevê-lo", async () => {
  const stub = stubFetch(({ init }) => init.method === "PATCH"
    ? jsonResponse([])
    : jsonResponse([{ status: "read" }]));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    assert.equal(await rpc.updateMessageStatus(CONFIG.connectionId, "MSG:2", "sent"), true);
    assert.equal(stub.calls.length, 2);
    const patch = new URL(stub.calls[0].url);
    assert.doesNotMatch(patch.searchParams.get("or"), /status\.eq\.read/);
  } finally {
    stub.restore();
  }
});

test("mantém status pendente de persistência quando a mensagem ainda não existe", async () => {
  const stub = stubFetch(() => jsonResponse([]));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    assert.equal(await rpc.updateMessageStatus(CONFIG.connectionId, "MSG:3", "read"), false);
    assert.equal(stub.calls.length, 2);
  } finally {
    stub.restore();
  }
});

test("recusa status inválido antes de chamar o Data API", async () => {
  const stub = stubFetch(() => jsonResponse([]));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(() => rpc.updateMessageStatus(CONFIG.connectionId, "MSG:4", "pending"), /invalid_message_status_update/);
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});


test("marca envio de texto ambíguo como unknown via RPC escopada", async () => {
  const stub = stubFetch(() => jsonResponse(true));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    assert.equal(await rpc.markOutboundRequestUnknown(
      CONFIG.connectionId,
      "33333333-3333-4333-8333-333333333333",
      "text",
      "transport_ambiguous",
    ), true);
    assert.match(stub.calls[0].url, /mark_whatsapp_outbound_text_request_unknown$/);
    assert.deepEqual(stub.calls[0].body, {
      p_connection_id: CONFIG.connectionId,
      p_request_id: "33333333-3333-4333-8333-333333333333",
      p_reason: "transport_ambiguous",
    });
    assert.equal(stub.calls[0].init.headers.Authorization, "Bearer service-role");
  } finally {
    stub.restore();
  }
});

test("recusa tipo ou motivo inválido antes de chamar o Supabase", async () => {
  const stub = stubFetch(() => jsonResponse(true));
  try {
    const rpc = createSupabaseRpc(CONFIG);
    await assert.rejects(() => rpc.markOutboundRequestUnknown(CONFIG.connectionId, "33333333-3333-4333-8333-333333333333", "media"), /invalid_outbound_unknown_request/);
    await assert.rejects(() => rpc.markOutboundRequestUnknown(CONFIG.connectionId, "33333333-3333-4333-8333-333333333333", "text", "bad reason"), /invalid_outbound_unknown_request/);
    assert.equal(stub.calls.length, 0);
  } finally {
    stub.restore();
  }
});
