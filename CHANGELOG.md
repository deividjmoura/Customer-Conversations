# Changelog

## [Unreleased]

### Added
- Exclusão definitiva de conexão WhatsApp em *Gerenciar conexões* ("Excluir permanentemente"): preflight com contagens e bloqueios explicados, confirmação pelo telefone completo e ciência explícita, resultado por camada e retomada segura de falhas parciais.
- Migration `0039_whatsapp_connection_purge.sql` com marca de exclusão, auditoria sem dados pessoais, preflight somente leitura (admin) e RPCs `service_role` de solicitação, estado, listagem de mídia, purga atômica e registro da conexão principal; serviço Baileys ganha `POST /connections/:id/purge`.
- Cliente administrativo Supabase exclusivo do servidor (`src/lib/supabase/admin.ts`), usado somente pela rota de exclusão definitiva depois de todas as validações.
- Documentação `docs/whatsapp-connection-purge.md` e auditoria PostgreSQL `connection-purge-audit.mjs` no CI e em `npm run test:db`.
- Contrato técnico `PhoneScope` (`all`, `single`, `multiple`) por sessão da interface, com prop controlada, parâmetros de dashboard e consulta server-side por IDs autorizados, sem novos controles visuais.
- Fundos de conversa claro e escuro fornecidos pelo usuário, com seleção automática por tema e opção de fundo liso preservada.
- Workspace WhatsApp Web com lista persistente, arena e contexto responsivo; busca, atalhos/emoji, recursos compartilhados e configurações integradas aos fluxos existentes.
- Preferências locais de fixar/silenciar por usuário e conexão e seleção de wallpaper, com testes de interação e dez cenários de navegador.
- Caixa de entrada por ID de conexão WhatsApp, com seletor permanente, preferência por usuário e navegação de notificações entre conexões.
- Arquivamento e restauração persistentes por conversa, sem excluir mensagens; consulta separada de arquivadas.
- Migration aditiva `0038_connection_scoped_inbox.sql`, proveniência explícita para novas mensagens e proteção contra alteração da identidade de conversas/mensagens.
- Relatório SQL somente leitura para auditoria de origem histórica e testes PostgreSQL 16 de isolamento, reconexão e arquivamento.

### Changed
- A rota de exclusão definitiva confere organização, papel admin e telefone sob RLS e só então chama a RPC de solicitação pelo cliente administrativo, enviando o admin da sessão e a principal da configuração do servidor; o serviço Baileys registra a principal no banco no boot e antes de cada purga.
- Conexão com exclusão pendente fica travada: some da restauração no boot, recusa reconexão/reset/pareamento/envio e mostra a etiqueta "Exclusão pendente"; `send_outbound_message`/`send_outbound_target` e `list_baileys_connections` recriadas com esse filtro.
- Polling continua atualizando a caixa, mas não inventa mensagens live a partir de deltas de não lidas; IDs reais deduplicam realtime global/chat e replay de reconexão/remount por usuário/aba.
- Serviço WhatsApp reutiliza a identidade cadastrada por conexão/sessão, com promise compartilhada, TTL de 60 segundos e invalidação no ciclo de vida; replay deixa de consultar a RPC por registro.
- Retirados os controles fora do escopo: novo atendimento, bloqueio, exclusão e exportação parcial.
- Conflitos com a `main` resolvidos preservando os ajustes aprovados de mídia, o refresh não bloqueante do envio e as proteções de identidade/conexão; fixtures de mídia declaram a conta observada.
- Paleta WhatsApp com escopo exclusivo do workspace/diálogos; rail modular, quadro, dock/split, mídia privada e pipeline de envio/reconciliação preservados.
- Demo carrega mensagens fictícias localmente sem contornar a validação UUID das APIs reais.
- Consultas do dashboard limitadas à conexão e ao estado de arquivamento; troca de conexão limpa painéis, dock, minimizadas e modo dividido.
- Cartões deixam de repetir o sufixo do telefone; ações de arquivamento usam ícones compactos com rótulo acessível.

### Security
- `request_whatsapp_connection_purge` deixou de ser executável por `authenticated`: só o `service_role` a chama, com o solicitante revalidado no banco (admin da mesma organização). Um administrador chamando a RPC diretamente pelo Supabase não consegue mais marcar nem bloquear a conexão principal.
- A conexão principal fica registrada em tabela privada sem grants; o trigger de `whatsapp_connections`, o preflight, a solicitação, a purga e o serviço a recusam por qualquer caminho. Liberações internas usam autorizações transacionais privadas em vez de `set_config` forjável.
- A exclusão definitiva apaga somente por ID de conexão (nunca por telefone de cliente), preserva clientes e outras conexões, protege a conexão principal e bloqueia quando há histórico sem `origin_connection_id`, origem cruzada, tenant divergente ou mídia compartilhada; Storage só aceita caminhos do prefixo exato e o banco recusa apagar enquanto restar objeto.
- Eventos fora dos telefones selecionados não disparam som, desktop ou refresh de inbox; origem persistida deve ser confiável/coerente e callbacks assíncronos são invalidados ao trocar escopo/usuário.
- Cache de identidade descarta falhas/timeouts e respostas de gerações antigas; cada registro bruto continua exigindo `ownerJids` originais e confirmação antes do envio à ingestão, sem herdar o dono do socket atual.
- Recursos não expostos pelo backend (presença, digitando, QR, bloqueio e exclusão) ficam fora do escopo; nenhum indicador ou capacidade de backend é simulado.
- Preview embutido exige flag explícita em desenvolvimento; CSP e bloqueio de iframe de produção permanecem ativos.
- Ações da caixa de entrada informam a conexão esperada e são verificadas com RLS antes de leitura/envio; autorizações existentes continuam obrigatórias.
- Ingestão de eventos brutos valida a conta observada no recebimento antes da persistência. Journals brutos antigos sem evidência de conta permanecem pendentes, sem atribuição inferida; revisar antes de adotar esta versão do serviço.
- Nenhum dado histórico é movido ou corrigido automaticamente. A origem de mensagens legadas continua inconclusiva sem evidência independente.
