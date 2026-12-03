# Procedimento operacional — Adicionar novos números WhatsApp

**Público:** operadores/administradores que vão cadastrar, parear, administrar e manter
novos números WhatsApp no deployment multi-conta.
**Pré-requisito:** PR #13 (`feat/multi-whatsapp-accounts-and-conversations-features`)
mesclado e migrations aplicadas (0017–0026). Consulte
`docs/audit-whatsapp-connection-subsystem.md` para o contexto técnico.

> ⚠️ Este procedimento **não** pareia números reais, **não** envia mensagens e **não**
> modifica volumes/credenciais/variáveis de produção. Todo passo que toca o banco ou o
> serviço deve ser feito com autorização explícita e em ambiente adequado.

---

## 1. Configuração do deployment (Baileys service)

Antes de cadastrar qualquer número, o serviço Railway deve estar configurado:

| Variável | Obrigatória | Descrição |
|---|---|---|
| `WHATSAPP_CONNECT_ENABLED` | sim | `true` para ativar o serviço. |
| `SUPABASE_URL` | sim | HTTPS. |
| `SUPABASE_SERVICE_ROLE_KEY` | sim | Chave `service_role` do Supabase (server-side). |
| `WHATSAPP_PAIRING_TOKEN` | sim | ≥32 caracteres; token Bearer do serviço. |
| `WHATSAPP_CONNECTION_ID` | recomendada | UUID da **conexão principal**. Mantém a sessão principal na **raiz** do volume. Protege a exclusão da principal. |
| `WHATSAPP_MULTI_SESSION` | não | Padrão `true` (multi-conta). `false` restringe a 1 conexão. |
| `WHATSAPP_MANAGED_CONNECTION_IDS` | não | Escopo opcional por deployment (UUIDs separados por vírgula). |
| `WHATSAPP_AUTH_DIR` | não | Padrão `/app/data/whatsapp-auth`. |

No **app** (`.env.local` / produção): `WHATSAPP_SERVICE_URL`, `WHATSAPP_SERVICE_TOKEN`
e (opcional) `WHATSAPP_CONNECTION_ID`. A exclusão definitiva de conexão exige
também `WHATSAPP_CONNECTION_ID` e `SUPABASE_SERVICE_ROLE_KEY` (somente servidor) no app;
ver `docs/whatsapp-connection-purge.md`. O navegador **nunca** fala com o serviço —
token e URL ficam só no servidor.

## 2. Cadastrar e parear um novo número (painel)

1. Abra o painel → **Conexões WhatsApp** → **Nova conexão**.
2. Digite o **número** (E.164: `+DDI DDD + número`, ex. `+55 47 99616-2721`).
   Números locais brasileiros (10/11 dígitos) recebem `+55` automaticamente.
   Números com `+` e menos de 10 dígitos são rejeitados (contrato E.164).
3. Escolha o **tipo de conta** (Business/Pessoal).
4. Clique **Gerar código de pareamento**. O app:
   - resolve/cria a conexão no banco via RPC (org/seller derivados de `auth.uid()`);
   - solicita o código ao serviço na rota `/connections/<id>/pairing`;
   - retorna o código (60s) e o `connectionId`.
5. No aparelho: WhatsApp → **Aparelhos conectados** → **Conectar um aparelho** →
   **Conectar com número de telefone** → digite o código.
6. A identidade do número é confirmada pelo serviço (`buildIdentityDecision`).
   A conexão fica `connected` quando verificada.

**Códigos de erro comuns:**

| Código / mensagem | Causa | Ação |
|---|---|---|
| `phone_already_registered` (409) | Número já existe em outra conexão | Use a conexão existente ou outro número. |
| `connection_id_conflict` (409) | Conexão selecionada pertence a outra org | Selecione a conexão correta. |
| `phone_reassignment_not_allowed` (409) | Tentativa de trocar o número de uma conexão | Cadastre pelo telefone (não reescreva). |
| `session_already_registered` (409) | Sessão já pareada | Use **Reconectar** ou **Redefinir sessão**. |
| `phone_mismatch` (400) | Telefone digitado ≠ cadastro da conexão | Corrija o número ou use a conexão certa. |
| `connection_disabled` (409) | Conexão desconectada | **Reconectar** antes de gerar código. |
| Serviço indisponível (502) | Railway fora / timeout / DNS | O cadastro foi feito; tente novamente com o mesmo número. |


### Diagnóstico: `Invalid buffer` ao gerar/vincular o código

Se o log do serviço registrar `unexpected error in 'handling notification'` com stack em `toRequiredBuffer` / `processNotification` dentro de `link_code_companion_reg`, a notificação pode ser apenas um evento preliminar sem os campos criptográficos do pareamento. O Baileys `7.0.0` não valida esse payload antes de ler os buffers. O serviço aplica um guard local em `postinstall`: ignora apenas notificações sem `primary_identity_pub`, sem registrar o conteúdo do nó; notificações com o campo continuam pelo fluxo original.

O patch não equivale a suporte a passkeys nem corrige rejeições posteriores do servidor (por exemplo, um `stream:error 516`). Depois do deploy, gere um código novo uma vez para a mesma conexão e valide o estado. Se o WhatsApp ainda rejeitar, preserve a sessão/volume e analise o novo log; não exclua nem recadastre o número como tentativa de correção.

## 3. Administrar conexões (por número)

Na lista **Conexões WhatsApp**, cada número oferece:

- **Conectar** (ou **Novo código**): gera/reutiliza um código de pareamento para a
  conexão selecionada.
- **Desconectar:** registra a intenção (`auto_connect=false`), encerra o socket e
  **preserva** credenciais, conversas e o registro. **Não** exclui nada.
- **Reconectar:** reabilita a restauração e reabre o socket sem apagar credenciais.
- **Redefinir sessão:** operação separada e destrutiva **apenas das credenciais
  locais**; exige `confirm:true` se a sessão estiver registrada e conectada. Não é
  executada pelo botão padrão.
- **Excluir:** remove **somente o cadastro** (sem conversas e sem sessão Baileys).
  Exige confirmação do telefone exato e bloqueia a conexão principal.

**Isolamento garantido:** cada número tem sessão, socket e diretório de autenticação
próprios. Desconectar/reconectar/excluir um **nunca** afeta os outros números.

## 4. Reconexão e restauração após reinício

- **Reconexão automática:** o serviço aplica backoff exponencial (5s→5min, ≤8
  tentativas) após fechamentos transitórios.
- **Restauração no boot:** o serviço lista conexões via `list_baileys_connections`
  e restaura **somente** as que têm `auto_connect=true`, credenciais registradas e
  sem marcadores `disabled`/`logged-out`/`identity-rejected`.
- **Marcadores persistidos** (ao lado das credenciais): `session.disabled`
  (desconexão explícita), `session.logged-out` (WhatsApp invalidou),
  `session.identity-rejected` (telefone divergente — só em conexões secundárias).

## 5. Exclusão segura

A exclusão remove o registro da conexão **apenas quando**:

- não é a conexão principal (`WHATSAPP_CONNECTION_ID`);
- **não há** credenciais/socket/pareamentos em andamento;
- **não há** conversas vinculadas;
- o telefone confirmado corresponde ao cadastro.

Em qualquer uma dessas condições, a exclusão é bloqueada e os registros
(conversas, mensagens, credenciais) são preservados. A exclusão é feita pelo
serviço via RPC `delete_unpaired_whatsapp_connection` (`service_role`-only) —
o navegador nunca delete diretamente.

## 6. Verificação de consistência (sem tocar em produção)

- **Banco é a fonte de verdade:** estado das conexões vem de
  `whatsapp_connections` (status, auto_connect, disconnected_at).
- **Estado ao vivo** (`service_connected`, `service_registered`, código de fechamento)
  vem do serviço via `/connections` (best-effort; pode estar indisponível).
- **Realtime:** mudanças em `whatsapp_connections` atualizam o painel automaticamente.
- **Unicidade global de telefone:** índice único (0026) impede o mesmo número em
  duas conexões, mesmo de orgs diferentes.

## 7. Nomes exibidos nas conversas

O serviço sincroniza os nomes que o Baileys disponibiliza em `messaging-history.set.contacts`, `contacts.upsert` e `contacts.update`. A prioridade é o nome salvo (`name`), depois o nome verificado (`verifiedName`) e, por fim, o nome público do perfil (`notify`). Mensagens recebidas também continuam fornecendo `pushName` como fallback.

Na versão 7 do Baileys, os identificadores podem vir como PN (`@s.whatsapp.net`) ou LID (`@lid`). O serviço só sincroniza o nome quando consegue resolver o LID para um telefone real por meio do mapeamento da própria sessão; nunca usa um LID como se fosse número de telefone.

**Limitação do WhatsApp/Baileys:** o campo `name` da agenda do aparelho nem sempre é entregue pelo protocolo. Em alguns casos, só existe `notify`, que é o nome público escolhido pela outra pessoa no WhatsApp, e não o apelido que o operador salvou na agenda do celular. Quando a agenda local não é fornecida, o sistema não inventa nem tenta adivinhar esse nome.

A sincronização é limitada à organização e à conexão que originou o evento. Nomes marcados como `manual` no banco são preservados e não são substituídos por atualizações automáticas.

## 8. Não fazer

- Não altere números já cadastrados (a troca de número não é suportada por
  reescrita — cadastre pelo telefone).
- Não apague/substitua credenciais ou diretórios de autenticação manualmente.
- Não desconecte/pareia números reais em ambiente de produção sem autorização.
- Não aplique migrations em produção sem revisão.
- Não ative flags de multi-conta sem ter PR #13 mesclado e migrations aplicadas.
