# Customer Conversations · Baileys connector

Serviço privado de ingestão de mensagens via sessão WhatsApp Web vinculada, inspirado na ponte do SEGA_stats_bot. Não usa WhatsApp Cloud API, não envia mensagens e não executa respostas automáticas.

## Modelo de execução

- Serviço Node.js independente, destinado à Railway.
- Um processo e uma sessão por registro de `whatsapp_connections`.
- O volume persistente deve ser montado em `/app/data`.
- A sessão Baileys fica em `/app/data/whatsapp-auth`.
- O serviço usa apenas RPCs restritas no Supabase para persistir mensagens.
- A chave `service_role` fica exclusivamente nas variáveis privadas do serviço Railway.
- Não configurar `SUPABASE_SERVICE_ROLE_KEY` na Vercel nem no navegador.

## Variáveis Railway

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `WHATSAPP_CONNECT_ENABLED` | Sim | Deve ser `true` somente depois da configuração. |
| `SUPABASE_URL` | Sim | URL HTTPS do projeto Supabase dedicado. |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Chave service_role, somente no serviço privado Railway. |
| `WHATSAPP_CONNECTION_ID` | Sim | UUID da conexão já cadastrada em `public.whatsapp_connections`. |
| `WHATSAPP_AUTH_DIR` | Não | Diretório da sessão; padrão `/app/data/whatsapp-auth`. |
| `WHATSAPP_PAIR_PHONE` | Não | Número completo com DDI, apenas dígitos, para solicitar código de pareamento. |
| `LOG_LEVEL` | Não | Nível Pino; padrão `warn`. |

A conexão precisa existir no banco e apontar para um vendedor da mesma organização. O serviço não cria organizações, vendedores ou conexões.

## Instalação

1. Aplique `supabase/migrations/0011_baileys_ingestion.sql` no projeto Supabase dedicado.
2. Crie a conexão em `whatsapp_connections` pelo fluxo administrativo autorizado. Não invente nem reutilize IDs de outra organização.
3. Crie um serviço Railway apontando para este repositório e defina o Root Directory como `whatsapp-service`.
4. Configure as variáveis acima, mantendo `WHATSAPP_CONNECT_ENABLED=false`.
5. Monte um Railway Volume em `/app/data`.
6. Faça o deploy e confira os logs. Configure `WHATSAPP_PAIR_PHONE` com o número da conta e, após reiniciar, use o código temporário no WhatsApp > Aparelhos conectados > Conectar aparelho > Conectar com número.
7. Depois do pareamento e de confirmar que o volume persiste a sessão, habilite `WHATSAPP_CONNECT_ENABLED=true`.

Nunca publique códigos de pareamento, arquivos de autenticação, chaves ou números pessoais em commits, tickets ou logs compartilhados.

## Limites de ingestão e privacidade

- Somente chats individuais com JID `@s.whatsapp.net`.
- Grupos, status, broadcasts e JIDs LID não são ingeridos.
- Eventos `notify` e `append` são aceitos para registrar mensagens recebidas e enviadas pela conta vinculada.
- Sincronização de histórico é desativada.
- Mensagens de protocolo, reações, revogações e tipos não suportados são ignorados.
- Mídias não são baixadas; somente tipo, legenda e metadados básicos são armazenados.
- Entrega repetida é idempotente no banco.
- O conector não importa a lista de contatos nem inicia conversas.
- Não há nenhuma chamada de envio de mensagem no serviço.

Baileys é uma biblioteca comunitária não oficial e pode sofrer instabilidade, mudanças ou restrições pelo WhatsApp. Uso interno não elimina esses riscos.

## Desenvolvimento e testes

Requer Node.js 22+:

```bash
npm install
npm test
```

Os testes de normalização não conectam ao WhatsApp nem acessam o Supabase.
