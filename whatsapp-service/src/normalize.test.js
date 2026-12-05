import test from "node:test";
import assert from "node:assert/strict";
import {
  contactRecordsFromBaileysMessages,
  extractBaileysMessageMutation,
  isIgnorableProtocolMessage,
  isRecoverableMessage,
  normalizeBaileysContactName,
  normalizeBaileysMessage,
  normalizeBaileysMessageStatusUpdate,
} from "./normalize.js";

const base = {
  key: { remoteJid: "5511999999999@s.whatsapp.net", id: "ABCD", fromMe: false },
  messageTimestamp: 1796122800,
  pushName: "Cliente",
  message: { conversation: "Olá" },
};

test("usa o nome comercial verificado quando pushName não está disponível", () => {
  const event = normalizeBaileysMessage({
    ...base,
    pushName: "   ",
    verifiedBizName: "Empresa Verificada",
  });
  assert.equal(event.customer_name, "Empresa Verificada");
  assert.equal(event.sender_name, "Empresa Verificada");
});

test("normaliza mensagem direta recebida", () => {
  const event = normalizeBaileysMessage(base);
  assert.equal(event.direction, "inbound");
  assert.equal(event.customer_phone, "+5511999999999");
  assert.equal(event.content, "Olá");
  assert.equal(event.message_type, "text");
});

test("aceita JID de telefone quando o alias alternativo é LID", () => {
  const event = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, remoteJidAlt: "opaque@lid" },
  });
  assert.equal(event.customer_phone, "+5511999999999");
});

test("normaliza mensagens enviadas pela própria conta como outbound", () => {
  const event = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, fromMe: true },
    pushName: "Minha conta",
  });
  assert.equal(event.direction, "outbound");
  assert.equal(event.customer_phone, "+5511999999999");
  assert.equal(event.customer_name, null);
  assert.equal(event.sender_name, null);
  assert.equal(event.content, "Olá");
});

test("usa remoteJidAlt para resolver histórico endereçado por LID", () => {
  const event = normalizeBaileysMessage({
    ...base,
    key: {
      ...base.key,
      remoteJid: "opaque123@lid",
      remoteJidAlt: "5511888888888@s.whatsapp.net",
    },
  });
  assert.equal(event.customer_phone, "+5511888888888");
});

test("classifica grupos e preserva remetente sem exigir telefone para o chat", () => {
  const event = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, remoteJid: "120363012345678901@g.us", participant: "5511888888888@s.whatsapp.net" },
    chatName: "Equipe Comercial",
  });
  assert.equal(event.chat_type, "group");
  assert.equal(event.chat_jid, "120363012345678901@g.us");
  assert.equal(event.chat_name, "Equipe Comercial");
  assert.equal(event.customer_phone, null);
  assert.equal(event.sender_jid, "5511888888888@s.whatsapp.net");
  assert.equal(event.sender_name, "Cliente");
});

test("classifica lista de transmissão e ignora status", () => {
  const event = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, remoteJid: "5511999999999@broadcast" },
  });
  assert.equal(event.chat_type, "broadcast");
  assert.equal(event.chat_name, "Lista de transmissão");
  assert.equal(event.customer_phone, null);
  assert.equal(normalizeBaileysMessage({
    ...base, key: { ...base.key, remoteJid: "status@broadcast" },
  }), null);
  assert.equal(normalizeBaileysMessage({
    ...base, key: { ...base.key, remoteJid: "true_status@broadcast" },
  }), null);
  const cUs = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, remoteJid: "5511999999999@c.us" },
    messageTimestamp: { low: 1796122800, high: 0, unsigned: true },
  });
  assert.equal(cUs.chat_jid, "5511999999999@s.whatsapp.net");
  assert.equal(cUs.customer_phone, "+5511999999999");
});

test("mantém conversa individual compatível e ignora LID não resolvido", () => {
  const direct = normalizeBaileysMessage(base);
  assert.equal(direct.chat_type, "direct");
  assert.equal(direct.chat_jid, "5511999999999@s.whatsapp.net");
  const directWithDevice = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, remoteJid: "5511999999999:12@s.whatsapp.net" },
  });
  assert.equal(directWithDevice.chat_jid, "5511999999999@s.whatsapp.net");
  assert.equal(normalizeBaileysMessage({
    ...base, key: { ...base.key, remoteJid: "abc@lid", remoteJidAlt: "" },
  }), null);
});

test("ignora mensagens sem ID, timestamp ou conteúdo suportado", () => {
  assert.equal(normalizeBaileysMessage({ ...base, key: { ...base.key, id: "" } }), null);
  assert.equal(normalizeBaileysMessage({ ...base, messageTimestamp: undefined }), null);
  assert.equal(normalizeBaileysMessage({ ...base, message: { protocolMessage: {} } }), null);
});

test("extrai legenda e metadados de mídia sem baixar arquivos", () => {
  const event = normalizeBaileysMessage({
    ...base,
    message: { imageMessage: { caption: "Foto", mimetype: "image/jpeg", fileLength: 1234 } },
  });
  assert.equal(event.message_type, "image");
  assert.equal(event.content, "Foto");
  assert.equal(event.media_size_bytes, 1234);
});

test("reconhece figurinha recebida como imagem WebP e a considera recuperável", () => {
  const message = {
    ...base,
    key: { ...base.key, id: "STICKER-001" },
    message: {
      stickerMessage: {
        mimetype: "image/webp",
        fileLength: 4096,
      },
    },
  };

  const event = normalizeBaileysMessage(message);
  assert.equal(isRecoverableMessage(message), true);
  assert.equal(event.message_type, "image");
  assert.equal(event.media_mime_type, "image/webp");
  assert.equal(event.media_filename, "figurinha.webp");
  assert.equal(event.media_size_bytes, 4096);
  assert.equal(event.media_is_gif, false);
});

test("desembrulha figurinha efêmera e assume WebP quando o MIME não vem informado", () => {
  const message = {
    ...base,
    key: { ...base.key, id: "STICKER-EPHEMERAL-001" },
    message: {
      ephemeralMessage: {
        message: {
          stickerMessage: {
            fileLength: 2048,
          },
        },
      },
    },
  };

  const event = normalizeBaileysMessage(message);
  assert.equal(isRecoverableMessage(message), true);
  assert.equal(event.message_type, "image");
  assert.equal(event.media_mime_type, "image/webp");
  assert.equal(event.media_filename, "figurinha.webp");
  assert.equal(event.media_size_bytes, 2048);
});

test("identifica GIFs do WhatsApp enviados como vídeo", () => {
  const event = normalizeBaileysMessage({
    ...base,
    message: {
      videoMessage: {
        mimetype: "video/mp4",
        fileLength: 2048,
        gifPlayback: true,
      },
    },
  });
  assert.equal(event.message_type, "video");
  assert.equal(event.media_is_gif, true);
  assert.equal(event.media_mime_type, "video/mp4");
});

test("classifica GIF enviado como documento pelo MIME e preserva a animação", () => {
  const event = normalizeBaileysMessage({
    ...base,
    message: {
      documentMessage: {
        mimetype: "image/gif",
        fileName: "animacao.gif",
        fileLength: 4096,
        caption: "GIF",
      },
    },
  });
  assert.equal(event.message_type, "image");
  assert.equal(event.media_is_gif, true);
  assert.equal(event.media_mime_type, "image/gif");
  assert.equal(event.media_filename, "animacao.gif");
  assert.equal(event.content, "GIF");
});

test("reconhece GIF enviado como documento quando o MIME é genérico", () => {
  const event = normalizeBaileysMessage({
    ...base,
    message: {
      documentMessage: {
        mimetype: "application/octet-stream",
        fileName: "animacao.gif",
        fileLength: 4096,
      },
    },
  });
  assert.equal(event.message_type, "image");
  assert.equal(event.media_is_gif, true);
  assert.equal(event.media_mime_type, "image/gif");
});


test("prioriza nome salvo, depois nome verificado e push name do WhatsApp", () => {
  assert.equal(
    normalizeBaileysContactName({ name: "Nome da agenda", verifiedName: "Empresa", notify: "Nome público" }),
    "Nome da agenda",
  );
  assert.equal(
    normalizeBaileysContactName({ verifiedName: "Empresa verificada", notify: "Nome público" }),
    "Empresa verificada",
  );
  assert.equal(normalizeBaileysContactName({ notify: "Nome público" }), "Nome público");
});

test("não trata telefone, espaços ou contato sem nome como nome", () => {
  assert.equal(normalizeBaileysContactName({ name: "+55 (47) 99999-0000" }), null);
  assert.equal(normalizeBaileysContactName({ name: "   ", notify: "" }), null);
  assert.equal(normalizeBaileysContactName(null), null);
  assert.equal(normalizeBaileysContactName({}), null);
});


test("sanitiza pushName e ignora nomes de mensagem que são apenas telefone", () => {
  const numeric = normalizeBaileysMessage({
    ...base,
    pushName: "+55 (47) 99999-0000",
  });
  assert.equal(numeric.customer_name, null);
  assert.equal(numeric.sender_name, null);

  const human = normalizeBaileysMessage({
    ...base,
    pushName: "  Ana\n Costa  ",
  });
  assert.equal(human.customer_name, "Ana Costa");
  assert.equal(human.sender_name, "Ana Costa");
});

test("regressão invalid_message: PN simples e PN com dispositivo geram o mesmo JID canônico", () => {
  for (const fromMe of [false, true]) {
    for (const remoteJid of ["5511999999999@s.whatsapp.net", "5511999999999:17@s.whatsapp.net"]) {
      const event = normalizeBaileysMessage({ ...base, key: { ...base.key, fromMe, remoteJid } });
      assert.equal(event.chat_jid, "5511999999999@s.whatsapp.net");
      assert.equal(event.direction, fromMe ? "outbound" : "inbound");
      assert.equal(event.sender_jid, fromMe ? null : event.chat_jid);
    }
  }
});

test("participante PN alternativo é canônico e separado do grupo/LID", () => {
  const event = normalizeBaileysMessage({ ...base, key: { ...base.key, remoteJid: "120363000000001@g.us", participant: "1234@lid", participantAlt: "5511999999999:4@s.whatsapp.net" } });
  assert.equal(event.chat_jid, "120363000000001@g.us");
  assert.equal(event.sender_jid, "5511999999999@s.whatsapp.net");
  assert.equal(event.customer_phone, null);
});

test("Long serializado no WAL e PN legado são canônicos sem relaxar validação", () => {
  const event = normalizeBaileysMessage({ ...base, key: { ...base.key, remoteJid: "5511999999999@c.us" }, messageTimestamp: { low: -2094967296, high: 0, unsigned: true } });
  assert.equal(event.chat_jid, "5511999999999@s.whatsapp.net");
  assert.equal(event.sent_at, new Date(2200000000 * 1000).toISOString());
  for (const remoteJid of ["5511999999999@s.whatsapp.net@s.whatsapp.net", "5511a999999999@s.whatsapp.net", "true_status@broadcast"]) {
    assert.equal(normalizeBaileysMessage({ ...base, key: { ...base.key, remoteJid } }), null);
  }
});

test("detecta metadados de encaminhamento em texto estendido e mídia", () => {
  const forwardedText = normalizeBaileysMessage({
    ...base,
    message: {
      extendedTextMessage: {
        text: "Mensagem encaminhada",
        contextInfo: { isForwarded: true, forwardingScore: 2 },
      },
    },
  });
  assert.equal(forwardedText.is_forwarded, true);

  const forwardedPdf = normalizeBaileysMessage({
    ...base,
    message: {
      documentMessage: {
        mimetype: "application/pdf",
        fileName: "proposta.pdf",
        fileLength: 1024,
        contextInfo: { forwardingScore: 1 },
      },
    },
  });
  assert.equal(forwardedPdf.message_type, "document");
  assert.equal(forwardedPdf.is_forwarded, true);
});


test("usa displayName de chats quando name não está disponível", () => {
  assert.equal(
    normalizeBaileysContactName({ id: "5511999999999@s.whatsapp.net", displayName: "Nome público do chat" }),
    "Nome público do chat",
  );
});


test("extrai nomes de pushName apenas de mensagens recebidas em conversas diretas", () => {
  const contacts = contactRecordsFromBaileysMessages([
    { key: { remoteJid: "5511999999999@s.whatsapp.net", fromMe: false }, pushName: "Nome direto" },
    { key: { remoteJid: "opaque-contact@lid", fromMe: false }, pushName: "Nome LID" },
    { key: { remoteJid: "120363012345678901@g.us", fromMe: false }, pushName: "Nome de grupo" },
    { key: { remoteJid: "5511888888888@s.whatsapp.net", fromMe: true }, pushName: "Meu nome" },
    { key: { remoteJid: "5511777777777@s.whatsapp.net", fromMe: false }, pushName: "+55 11 77777-7777" },
  ]);
  assert.deepEqual(contacts, [
    { id: "5511999999999@s.whatsapp.net", name: "Nome direto" },
    { id: "opaque-contact@lid", name: "Nome LID" },
  ]);
});

test("desembrulha viewOnceMessageV2Extension e deviceSentMessage sem perder áudio ou texto multi-device", () => {
  const viewOnceAudio = normalizeBaileysMessage({
    ...base,
    message: {
      viewOnceMessageV2Extension: {
        message: {
          audioMessage: { mimetype: "audio/ogg; codecs=opus", fileLength: 4096 },
        },
      },
    },
  });
  assert.equal(viewOnceAudio.message_type, "audio");

  const deviceSent = normalizeBaileysMessage({
    ...base,
    key: { ...base.key, fromMe: true },
    message: {
      deviceSentMessage: {
        message: { conversation: "Enviada pelo celular vinculado" },
      },
    },
  });
  assert.equal(deviceSent.direction, "outbound");
  assert.equal(deviceSent.content, "Enviada pelo celular vinculado");
});

test("extrai mutações de protocolo (revoke, edit, reaction) e classifica frames de sincronização ignoráveis", () => {
  const revoke = extractBaileysMessageMutation({
    key: { remoteJid: "5511999999999@s.whatsapp.net", id: "PROTO-1", fromMe: false },
    messageTimestamp: 1796122900,
    message: {
      protocolMessage: {
        type: 0,
        key: { remoteJid: "5511999999999@s.whatsapp.net", id: "ORIG-1" },
      },
    },
  });
  assert.equal(revoke.mutation_type, "revoke");
  assert.equal(revoke.target_external_message_id, "ORIG-1");
  assert.equal(revoke.chat_jid, "5511999999999@s.whatsapp.net");

  const edit = extractBaileysMessageMutation({
    key: { remoteJid: "5511999999999@s.whatsapp.net", id: "PROTO-2", fromMe: false },
    messageTimestamp: 1796122950,
    message: {
      editedMessage: {
        message: {
          protocolMessage: {
            type: 14,
            key: { remoteJid: "5511999999999@s.whatsapp.net", id: "ORIG-2" },
            editedMessage: { conversation: "Texto corrigido" },
          },
        },
      },
    },
  });
  assert.equal(edit.mutation_type, "edit");
  assert.equal(edit.target_external_message_id, "ORIG-2");
  assert.equal(edit.content, "Texto corrigido");

  const reaction = extractBaileysMessageMutation({
    key: { remoteJid: "5511999999999@s.whatsapp.net", id: "REACT-1", fromMe: false },
    messageTimestamp: 1796122960,
    message: {
      reactionMessage: {
        key: { remoteJid: "5511999999999@s.whatsapp.net", id: "ORIG-2" },
        text: "❤️",
      },
    },
  });
  assert.equal(reaction.mutation_type, "reaction");
  assert.equal(reaction.emoji, "❤️");
  assert.equal(reaction.actor_key, "5511999999999@s.whatsapp.net");

  assert.equal(
    isIgnorableProtocolMessage({
      key: { remoteJid: "5511999999999@s.whatsapp.net", id: "SYNC-1" },
      message: { protocolMessage: { type: "HISTORY_SYNC_NOTIFICATION" } },
    }),
    true,
  );
});

test("normaliza progressão de status de entrega em messages.update para mensagens outbound", () => {
  assert.deepEqual(
    normalizeBaileysMessageStatusUpdate({
      key: { remoteJid: "5511999999999@s.whatsapp.net", id: "OUT-99", fromMe: true },
      update: { status: 3 },
    }),
    {
      external_message_id: "OUT-99",
      chat_jid: "5511999999999@s.whatsapp.net",
      status: "delivered",
      mutation: null,
    },
  );
  assert.equal(
    normalizeBaileysMessageStatusUpdate({
      key: { remoteJid: "5511999999999@s.whatsapp.net", id: "IN-99", fromMe: false },
      update: { status: 4 },
    }),
    null,
  );
});

test("ignora PENDING (1) porque não é status persistível e não deve entrar no WAL", () => {
  for (const status of [1, "PENDING"]) {
    assert.equal(
      normalizeBaileysMessageStatusUpdate({
        key: { remoteJid: "5511999999999@s.whatsapp.net", id: "OUT-PENDING", fromMe: true },
        update: { status },
      }),
      null,
    );
  }
});
