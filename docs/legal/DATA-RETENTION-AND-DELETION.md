# Política de Retenção, Desconexão e Exclusão de Dados — Customer Conversations

> **Nota de transparência (minuta operacional e informativa):** descreve os mecanismos reais de desconexão, arquivamento e exclusão implementados no **Customer Conversations** e identifica os prazos de guarda que dependem de aprovação administrativa/jurídica (`[CONFIRMAR COM O TITULAR]`).

**Versão:** 0.2-draft  
**Última atualização:** 2026-12-03  
**Fornecedor:** 69.987.201 DEIVID DE JESUS DE MOURA (CNPJ 69.987.201/0001-20)  
**Canal para solicitações:** servicosdegestaoqradmin@gmail.com

---

## 1. Princípio geral

Os dados pessoais e operacionais são mantidos apenas pelo tempo necessário para cumprir as finalidades legítimas informadas, executar o serviço para a organização cliente, resguardar o exercício regular de direitos e atender obrigações legais ou regulatórias.

---

## 2. Diferença entre arquivar, desconectar, redefinir sessão, remover cadastro e excluir permanentemente

Para evitar perda acidental de histórico comercial ou falsa expectativa de apagamento imediato, a Plataforma separa cinco ações distintas:

1. **Arquivar conversa (`archived_at`):**  
   Apenas retira a conversa da caixa de entrada principal e a move para a visão de Arquivadas da mesma conexão WhatsApp. **Nenhuma mensagem, mídia ou nota é apagada**, e a conversa pode ser restaurada a qualquer momento.
2. **Desconectar número WhatsApp (`disconnect`):**  
   Encerra a conexão ativa e desativa a reconexão automática (`auto_connect = false`, status `disconnected`), impedindo novas coletas ou envios. **Preserva integralmente** conversas, mensagens, contatos, mídias e notas já sincronizados na organização.
3. **Redefinir credenciais de pareamento (`reset`):**  
   Limpa apenas as chaves criptográficas da sessão Baileys no serviço conector para permitir um novo pareamento do mesmo número, **sem apagar** o histórico de conversas armazenado no banco.
4. **Remover cadastro de conexão (`delete` administrativo):**  
   Remove o vínculo operacional da conexão sem apagar automaticamente clientes compartilhados da organização.
5. **Excluir conexão WhatsApp permanentemente (`purge` — migration `0039_whatsapp_connection_purge.sql`):**  
   Fluxo administrativo irreversível em duas etapas com *preflight* obrigatório, digitação do número completo e ciência explícita. Bloqueia a conexão principal protegida e recusa a purga quando existe histórico legado sem `origin_connection_id` comprovado ou mídia compartilhada; quando elegível, encerra a sessão Baileys, remove credenciais/journals/receipts locais, apaga os objetos do bucket privado `whatsapp-media` sob `<connection_id>/` e remove atomicamente mensagens, conversas, filas outbound e o registro da conexão (preservando clientes, notas e vendedores da organização, além de trilha mínima sem dados pessoais em `whatsapp_connection_purges` e vínculo nulo `ON DELETE SET NULL` em `legal_acceptances`).

---

## 3. Matriz de retenção e prazos pendentes de confirmação

Os prazos numéricos definitivos abaixo não foram arbitrados por suposição e devem ser definidos pelo titular em conjunto com a revisão jurídica/comercial antes de operação comercial ampla:

| Categoria de registro | Finalidade | Regra técnica atual | Prazo máximo de retenção / expurgo |
| --- | --- | --- | --- |
| **Conta de usuário e perfil (`auth.users`, `profiles`)** | Autenticação por e-mail e controle de acesso ao tenant | Mantido enquanto a conta/organização estiver ativa | `[CONFIRMAR COM O TITULAR]` após pedido de encerramento |
| **Convites de organização (`organization_invitations`)** | Ingresso seguro de membros por token `SHA-256` | Convite expira automaticamente em **7 dias** para uso; registro histórico permanece para auditoria do tenant | `[CONFIRMAR COM O TITULAR]` |
| **Conversas, mensagens, contatos e notas (`conversations`, `messages`, `customers`, `customer_notes`)** | Operação de atendimento controlada pela Empresa Cliente | Mantidos sob controle da organização até exclusão da conexão/conta | `[CONFIRMAR COM O TITULAR]` (definir janela pós-encerramento contratual) |
| **Mídias privadas (`whatsapp-media` no Supabase Storage)** | Exibição e envio de imagens, áudios, vídeos e documentos no atendimento | Armazenadas em bucket privado (`public = false`); rotina `list_orphaned_whatsapp_media` apoia higienização de órfãos | `[CONFIRMAR COM O TITULAR]` |
| **Logs de acesso administrativo (`admin_conversation_access`)** | Segurança, rastreabilidade interna e prevenção a abuso | Vinculados à organização com `on delete cascade` ao remover organização | `[CONFIRMAR COM O TITULAR]` |
| **Registros de aceite jurídico (`legal_acceptances`)** | Comprovação de aceite de Termos, Privacidade e Consentimento WhatsApp | Registro imutável com versão e carimbo UTC (`whatsapp_connection_id` passa a `NULL` caso a conexão seja purgada) | Guarda pelo prazo prescricional legal aplicável (`[CONFIRMAR COM O TITULAR]`) |
| **Contadores de proteção de acesso (`private.auth_rate_limits`)** | Prevenção contra abuso e enumeração no envio de links mágicos | Armazena apenas chaves protegidas `HMAC-SHA256` (nunca e-mail ou IP em texto aberto) com janela de **15 minutos** e limpeza automática de registros expirados | Expiração técnica em **15 minutos** |
| **Cópias de segurança (backups de infraestrutura)** | Recuperação de desastres no provedor de banco/volume | Gerenciados conforme plano ativo no Supabase e na Railway | `[CONFIRMAR COM O TITULAR]` *(verificar ciclo real do plano contratado)* |

---

## 4. Solicitação de encerramento de conta ou eliminação de dados

1. **Solicitação pelo administrador da Empresa Cliente (Controladora):**  
   O administrador autenticado pode excluir conexões pelo painel ou solicitar o encerramento integral da organização pelo e-mail **servicosdegestaoqradmin@gmail.com** a partir do endereço de e-mail administrativo cadastrado.
2. **Solicitação por titular externo (cliente final ou contato de conversa):**  
   Pedidos enviados para **servicosdegestaoqradmin@gmail.com** serão verificados quanto à identidade mínima do solicitante. Tratando-se de conversa sob controladoria de uma Empresa Cliente específica, o pedido será encaminhado à respectiva Controladora para deliberação, prestando o Fornecedor o suporte técnico cabível.
3. **Exceções legais à eliminação imediata:**  
   Poderão ser conservados os dados estritamente necessários para cumprimento de obrigação legal ou regulatória (art. 16, I, LGPD), exercício regular de direitos em processo judicial, administrativo ou arbitral e preservação de evidências de segurança.

---

## 5. Tratamento em backups

Registros removidos das tabelas ativas podem permanecer temporariamente em snapshots automatizados de recuperação de desastres mantidos pelos provedores de infraestrutura até a sobrescrita natural do ciclo de backup (`[CONFIRMAR COM O TITULAR]`), permanecendo inacessíveis para uso operacional cotidiano.
