# Changelog

## [Unreleased]

### Added
- Contrato técnico `PhoneScope` (`all`, `single`, `multiple`) por sessão da interface, com prop controlada, parâmetros de dashboard e consulta server-side por IDs autorizados, sem novos controles visuais.
- Fundos de conversa claro e escuro fornecidos pelo usuário, com seleção automática por tema e opção de fundo liso preservada.
- Workspace WhatsApp Web com lista persistente, arena e contexto responsivo; busca, atalhos/emoji, recursos compartilhados e configurações integradas aos fluxos existentes.
- Preferências locais de fixar/silenciar por usuário e conexão e seleção de wallpaper, com testes de interação e dez cenários de navegador.
- Caixa de entrada por ID de conexão WhatsApp, com seletor permanente, preferência por usuário e navegação de notificações entre conexões.
- Arquivamento e restauração persistentes por conversa, sem excluir mensagens; consulta separada de arquivadas.
- Migration aditiva `0038_connection_scoped_inbox.sql`, proveniência explícita para novas mensagens e proteção contra alteração da identidade de conversas/mensagens.
- Relatório SQL somente leitura para auditoria de origem histórica e testes PostgreSQL 16 de isolamento, reconexão e arquivamento.

### Changed
- Polling continua atualizando a caixa, mas não inventa mensagens live a partir de deltas de não lidas; IDs reais deduplicam realtime global/chat e replay de reconexão/remount por usuário/aba.
- Serviço WhatsApp reutiliza a identidade cadastrada por conexão/sessão, com promise compartilhada, TTL de 60 segundos e invalidação no ciclo de vida; replay deixa de consultar a RPC por registro.
- Retirados os controles fora do escopo: novo atendimento, bloqueio, exclusão e exportação parcial.
- Conflitos com a `main` resolvidos preservando os ajustes aprovados de mídia, o refresh não bloqueante do envio e as proteções de identidade/conexão; fixtures de mídia declaram a conta observada.
- Paleta WhatsApp com escopo exclusivo do workspace/diálogos; rail modular, quadro, dock/split, mídia privada e pipeline de envio/reconciliação preservados.
- Demo carrega mensagens fictícias localmente sem contornar a validação UUID das APIs reais.
- Consultas do dashboard limitadas à conexão e ao estado de arquivamento; troca de conexão limpa painéis, dock, minimizadas e modo dividido.
- Cartões deixam de repetir o sufixo do telefone; ações de arquivamento usam ícones compactos com rótulo acessível.

### Security
- Eventos fora dos telefones selecionados não disparam som, desktop ou refresh de inbox; origem persistida deve ser confiável/coerente e callbacks assíncronos são invalidados ao trocar escopo/usuário.
- Cache de identidade descarta falhas/timeouts e respostas de gerações antigas; cada registro bruto continua exigindo `ownerJids` originais e confirmação antes do envio à ingestão, sem herdar o dono do socket atual.
- Recursos não expostos pelo backend (presença, digitando, QR, bloqueio e exclusão) ficam fora do escopo; nenhum indicador ou capacidade de backend é simulado.
- Preview embutido exige flag explícita em desenvolvimento; CSP e bloqueio de iframe de produção permanecem ativos.
- Ações da caixa de entrada informam a conexão esperada e são verificadas com RLS antes de leitura/envio; autorizações existentes continuam obrigatórias.
- Ingestão de eventos brutos valida a conta observada no recebimento antes da persistência. Journals brutos antigos sem evidência de conta permanecem pendentes, sem atribuição inferida; revisar antes de adotar esta versão do serviço.
- Nenhum dado histórico é movido ou corrigido automaticamente. A origem de mensagens legadas continua inconclusiva sem evidência independente.
