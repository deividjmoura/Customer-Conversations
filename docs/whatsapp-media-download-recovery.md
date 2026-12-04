# Recuperação de mídia recebida do WhatsApp

## Evidência operacional (2026-12-04)

A consulta aos logs Railway do serviço `whatsapp-baileys` mostrou falhas de download durante sincronização histórica (`origin=history`). Em uma amostra recente de 5.000 eventos, os status HTTP foram:

- 4.590 respostas 403;
- 85 respostas 404;
- 196 respostas 410;
- 129 respostas 500.

O log não contém URLs, telefones, JIDs, conteúdo ou IDs originais das mensagens. Portanto, não permite afirmar que todos os 403 tenham a mesma causa nem verificar a idade de cada anexo.

## Causa confirmada para 404/410

O serviço usa `@whiskeysockets/baileys@7.0.0` e passa `reuploadRequest: session.socket.updateMediaMessage` para `downloadMediaMessage`. No caminho de download, a biblioteca lança `Boom` com o status HTTP em `error.output.statusCode`, mas a versão instalada verificava somente `error.status`. Por isso o reenvio automático para 404/410 não era acionado.

Referências upstream:
- WhiskeySockets/Baileys issue #2767: https://github.com/WhiskeySockets/Baileys/issues/2767
- Proposta de correção 404/410: https://github.com/WhiskeySockets/Baileys/pull/2834

## Tratamento de 403

Não é seguro solicitar reupload para qualquer 403: também pode indicar causas diferentes de expiração. A proposta upstream #2835 usa uma regra conservadora: reupload somente se o URL que realmente falhou tiver exatamente um parâmetro `oe` em hexadecimal válido e esse horário já tiver expirado. URLs sem `oe`, com `oe` duplicado/malformado ou com expiração futura não acionam reupload.

Referência: https://github.com/WhiskeySockets/Baileys/pull/2835

Essa proposta upstream foi fechada sem merge; a implementação local deve permanecer coberta por testes de regressão, sem ser confundida com correção oficial da biblioteca.

## Persistência, retry e duplicação

- A mensagem é gravada pela RPC de ingestão antes do download da mídia.
- O evento completo fica no journal WAL criptografado e sincronizado em disco antes da ingestão.
- Se o download falhar, o registro WAL não é removido; o journal agenda backoff exponencial e tenta novamente.
- O journal usa ID determinístico por conexão/chat/mensagem e serializa tentativas pelo mesmo ID.
- A RPC de ingestão usa `ON CONFLICT (conversation_id, external_message_id) DO NOTHING` e retorna a mensagem existente em replay; o journal usa ID determinístico e lock por registro.
- O objeto do Storage tem caminho SHA-256 determinístico por chat + ID externo e upload com `x-upsert: true`; replay reconcilia o mesmo objeto em vez de criar cópia.
- Se o vínculo da mídia no banco falhar após upload, o objeto não é removido (pode já estar referenciado); o WAL fica retido para repetir o upload idempotente e a RPC de vínculo.
- A mídia só é enviada ao Storage depois de ser baixada integralmente. Falha no upload mantém o WAL para retry, salvo rejeições permanentes explicitamente classificadas.

## Proteção contra excesso de logs

A consulta histórica Railway também encontrou 186 avisos de rate limit de logs no serviço Baileys, com 20.393 mensagens descartadas no período de retenção consultado (7 dias). Dois logs por evento de mídia falha eram emitidos: o erro de download e o aviso de que o WAL foi mantido para retry.

O runtime agora limita cada categoria por hash de conexão/origem/tipo/causa/status a um log por minuto e inclui `suppressedSinceLastLog` no próximo evento liberado. O limite de chaves em memória é 500. Isso afeta somente observabilidade; não remove WAL, não reduz tentativas e não altera a persistência das mensagens ou arquivos.

## Sinal novo após a publicação de #118 (2026-12-04)

Nos primeiros minutos após o deployment da correção, a amostra de logs do Baileys registrou 51 falhas de download: 40 respostas 403, 2 respostas 404 e 9 respostas 412. O rate limiter suprimiu 115 mensagens repetidas nesse intervalo.

Na Baileys 7.0.0, o status 412 também é usado quando o telefone vinculado responde `MediaRetryNotification.ResultType.DECRYPTION_ERROR` durante o pedido de reupload. Porém, nos logs observados, `mediaRetryResult=null`; portanto, não está comprovado que esses 412 sejam respostas do dispositivo. Eles também podem ser HTTP 412 do servidor de mídia. O diagnóstico agora diferencia a origem quando o erro fornece essa evidência.

A mensagem bruta é mantida no WAL criptografado. A tipagem da Baileys define `mediaKey` como bytes (`Uint8Array`), mas o serializador anterior só preservava `Buffer`; um `Uint8Array` puro poderia ser gravado como objeto numérico e perder a semântica binária. A correção complementar:
- grava qualquer `Uint8Array` como `BufferBase64`;
- recupera registros legados somente quando o campo `mediaKey` tem exatamente 32 índices numéricos contíguos, cada um entre 0 e 255;
- não converte outros objetos numéricos;
- registra apenas `mediaRetryResult`, tipo e tamanho da chave, nunca os bytes.

A relação entre o 412 observado e a serialização de `mediaKey` é uma hipótese técnica forte, ainda não comprovada em cada registro histórico. Os novos campos de diagnóstico permitem confirmar o formato real sem expor a chave. A correção preserva também o WAL já existente; não reescreve nem apaga arquivos em produção.

## Normalização Base64 da mediaKey (PR #120)

Após o deployment da PR #119, os logs passaram a registrar `mediaKeyKind=string` e `mediaKeyLength=44` em falhas 412. Isso é compatível com uma chave de 32 bytes codificada em Base64 padrão, mas o conteúdo não é logado.

A PR #120 converte o campo `mediaKey` somente quando:
- Base64 padrão tem 44 caracteres, padding válido e decodificação canônica para exatamente 32 bytes; ou
- Base64url tem 43 caracteres e decodifica canonicamente para exatamente 32 bytes.

A conversão acontece no write do WAL e no read de registros legados. Strings que não passarem na validação permanecem intactas; nenhum outro campo string é convertido. Testes cobrem Base64, Base64url, valores malformados, WAL novo e WAL legado.

## Limitações

- Uma resposta `NOT_FOUND` do telefone ao pedido de reupload significa que o dispositivo vinculado não conseguiu fornecer aquele arquivo; o sistema não pode recuperar bytes que não estejam disponíveis no WhatsApp/telefone.
- Falhas 500 continuam transitórias e permanecem sujeitas a backoff.
- O log atual não permite provar se os 403 são todos URLs expirados. A regra `oe` evita pedir reupload sem evidência no próprio URL.
- Nenhum teste desta correção exige sessão WhatsApp, número real, dados de cliente ou conexão de produção. Os testes usam servidor HTTP local e mensagens sintéticas.

## Validação

`whatsapp-service/src/expired-media-reupload.test.js` usa a implementação instalada da Baileys contra um servidor HTTP local para cobrir 404, 410, 403 com expiração vencida, 403 sem expiração e 500. O teste comprova que o callback de reupload é chamado uma única vez e que o download tenta o URL renovado; o endpoint renovado responde 500 deliberadamente para encerrar o teste sem WhatsApp.
