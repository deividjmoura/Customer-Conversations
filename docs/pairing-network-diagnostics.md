# Diagnóstico web → Baileys (issue #27)

## Resultado e limites

Revisão em 2026-12-03: `service_unreachable` era a categoria genérica de uma
exceção do `fetch`, **não** uma prova de que o WhatsApp rejeitou o telefone.
A base já classificava DNS/recusa/timeout e registrava falhas de
`getConfiguredPhone` e `requestPairingCode()` no serviço.

Esta entrega corrige lacunas reproduzíveis:

- timeouts de socket/undici (`ETIMEDOUT`, `UND_ERR_CONNECT_TIMEOUT`,
  `UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_BODY_TIMEOUT`) não eram reconhecidos;
- causas plain-object e `AggregateError` de conexões IPv4/IPv6 não eram lidas;
- `return finish(response)` sem `await` deixava falhas assíncronas da leitura
  do corpo HTTP escaparem do `catch`, inclusive no fallback legado;
- nomes/códigos arbitrários de exceções podiam entrar no log. Agora somente
  nomes e códigos conhecidos são preservados; mensagens, stacks e objetos
  completos nunca entram no diagnóstico de rede.

**Causa raiz da ocorrência em produção: não confirmada neste ambiente.**
O sandbox não está no serviço web nem na rede privada do Railway; não tem
acesso ao DNS privado ou às credenciais operacionais. Um `ENOTFOUND` obtido
fora desse contexto não provaria falha do DNS no Railway. Não se fez essa
inferência nem se gerou pareamento real. Códigos DNS/recusa/timeout citados
nos testes são falhas injetadas, não observações de produção.

## Prova read-only no contexto correto

No terminal **do serviço web implantado**, usando as variáveis já existentes
(nunca copie tokens para issues/chat), execute em Node 22.12 ou mais recente:

```sh
node --experimental-strip-types scripts/diagnose-whatsapp-service.mjs
```

O script usa `WHATSAPP_SERVICE_URL` e `WHATSAPP_SERVICE_TOKEN` já configurados.
Não altera variáveis e só chama:

1. `GET /health`, sem token, para verificar DNS/TCP/HTTP;
2. `GET /connections`, com token, para verificar o contrato autenticado.

Timeout de cinco segundos por leitura, redirects desativados. Não exibe
URL, telefone, UUID, token ou corpo da resposta; descarta a listagem de
conexões. Saída contém apenas ação, status HTTP ou classificação sanitizada.
Exit code é 0 apenas quando ambas as leituras retornam HTTP 2xx. Um 2xx
confirma alcance/autorização HTTP, **não** saúde ou capacidade de pareamento
de uma sessão particular.

O destino esperado informado na issue é
`http://whatsapp-baileys.railway.internal:8080`. Verifique-o no painel de
configuração sem publicar o valor completo de outras variáveis. Não rode
POST `/pairing`, `/reconnect`, `/reset` ou envio para fazer esse diagnóstico.

| Resultado | Interpretação / próxima verificação |
| --- | --- |
| `service_not_configured` | URL/token ausentes no processo web |
| `dns_failure` + `ENOTFOUND`/`EAI_AGAIN` | DNS privado/projeto/ambiente; verificar no serviço web |
| `connection_refused` + `ECONNREFUSED` | DNS respondeu, porta/listener não aceitou conexão |
| `timeout` | caminho de rede/servidor não concluiu dentro do prazo |
| `http_error` 401/403 | serviço respondeu, autorização não foi aceita |
| `http_error` 404 | serviço respondeu, rota/base/deploy incompatível |
| `http_error` 5xx | serviço respondeu, investigar disponibilidade do backend |
| ambos `http_ok` | transporte/autorização acessíveis; investigar erro específico de sessão, se houver |

## Quando a chamada chega ao runtime

Os códigos HTTP/JSON já diferenciam normalização (`invalid_phone`), identidade
(`phone_mismatch`, `identity_lookup_failed`), estado de sessão
(`session_already_registered`, `connection_disabled`), prontidão
(`socket_not_ready`) e solicitação ao WhatsApp (`pairing_request_failed`).
Os logs por estágio existentes incluem `get_configured_phone`,
`request_pairing_code_retry` e `request_pairing_code` sem conteúdo da mensagem
de erro. Correlacione-os com os diagnósticos da camada web; não conclua que
uma rejeição HTTP é indisponibilidade de rede.

A documentação upstream foi consultada via GitHub em 2026-12-03:

- https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/socket/connecting.md
- https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/socket.ts

O guia aceita o evento `connecting` ou `qr` e a fonte verifica `ws.isOpen`
para enviar stanzas. **Não alteramos a prontidão do socket.**

## Segurança e validação

Testes automatizados cobrem configuração ausente, DNS, recusa, timeout
DOMException/socket/undici, AggregateError cíclico, HTTP com erro, rejeição
específica do Baileys, leitura interrompida no caminho novo/legado e ausência
de dados sensíveis no resultado do probe. O probe é testado com fetch falso
para provar que só usa GET, sem iniciar sessão e sem retornar corpos.

Nenhuma sessão, credencial, telefone, variável, migration ou volume de produção
foi alterado. A conectividade real da rede privada permanece uma verificação
operacional a executar no serviço web; não é simulada como validação realizada.
