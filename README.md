# Customer Conversations

Plataforma de atendimento e relacionamento com clientes pelo WhatsApp, com caixa de entrada compartilhada, múltiplas conexões independentes, recursos de CRM e gestão multiusuário por organização.

O produto está em operação e utiliza o Supabase como fonte de verdade dos dados e o serviço Baileys como conector de sessões WhatsApp. Cada número possui sessão própria e escopo independente.

## Funcionalidades disponíveis

### Atendimento e conversas
- Caixa de entrada com conversas e histórico de mensagens recebidas e enviadas.
- Atualização em tempo real, indicadores de mensagens não lidas e histórico paginado.
- Pesquisa e filtros de conversas, incluindo filtros por vendedor, data e conexão.
- Visualização por uma conexão, várias conexões selecionadas ou todas as conexões permitidas.
- Arquivamento e restauração de conversas sem apagar o histórico.
- Quadro Kanban para acompanhar o estado de atendimento, com retorno à caixa de conversas.
- Suporte a conversas individuais, grupos e listas de transmissão, com identificação apropriada do chat e do remetente quando disponível.
- Perfil do contato com informações, última interação, contagem de mensagens e conteúdo relacionado.

### Mensagens e arquivos
- Envio e recebimento de mensagens de texto.
- Envio, recebimento e visualização de imagens, áudios, vídeos e documentos compatíveis.
- Encaminhamento de mensagens dentro do escopo autorizado da organização.
- Resposta direta a uma mensagem, com referência visual no compositor e no histórico; no desktop, ação contextual por hover/foco e, no celular, botão acessível por toque.
- A citação enviada ao WhatsApp usa o identificador externo real da mensagem original; quando os metadados históricos não existem, a aplicação mantém o vínculo interno sem inventar uma citação no WhatsApp.
- Exclusão local de mensagens no painel, com confirmação e aviso explícito: a mensagem continua existindo no WhatsApp. O registro é preservado para auditoria e as mídias não são apagadas automaticamente.
- Indicadores de envio e entrega, com reconciliação de estados e recuperação de operações incertas.
- Armazenamento privado de mídia no Supabase Storage.
- Respostas rápidas acessíveis pelo atalho `/` no compositor; inserir uma resposta rápida não envia a mensagem automaticamente.
- Seleção de várias conversas e ação para marcá-las como lidas.
- Confirmações de leitura ao WhatsApp configuráveis por conexão e desligadas por padrão. A leitura interna do painel funciona independentemente dessa configuração.

### CRM e organização do atendimento
- Etiquetas por organização, com aplicação e filtros nas conversas.
- Notas internas e fluxo de trabalho/estado de atendimento.
- Atribuição e identificação de vendedor.
- Arquivamento persistente e organização da caixa por conexão.
- Preferências individuais de visualização e escopo de conexões.

### Conexões WhatsApp
- Múltiplos números conectados simultaneamente, cada um com sessão e credenciais isoladas.
- Pareamento por código e retomada de sessão existente.
- Desconexão e reconexão administrativa.
- Nome visual personalizado por conexão, exibido junto ao telefone, com criação e renomeação.
- Configuração individual de envio de confirmações de leitura.
- Exclusão definitiva de uma conexão com prévia, confirmação, proteção da conexão principal e retomada de operações interrompidas.
- Exclusão integral da organização, incluindo conexões, conversas, arquivos e membros vinculados, com fluxo de confirmação.

### Contas, equipe e segurança
- Cadastro e acesso por e-mail usando link mágico e fluxo PKCE.
- Provisionamento da organização após confirmação do e-mail e registro dos aceites obrigatórios.
- Convites para membros vinculados à organização.
- Controle de permissões administrativas e isolamento dos dados por organização.
- Row Level Security (RLS) nas tabelas operacionais e validações de autorização no servidor.
- Registro auditável de aceites legais e operações administrativas relevantes.
- Documentos institucionais e de privacidade publicados nas rotas próprias do produto.
- Exportação manual criptografada do PostgreSQL e do volume WhatsApp existente, com hashes SHA-256 e verificação local; não há backup automático nem infraestrutura adicional criada por esse recurso.

## Aplicações e arquitetura

- **Painel web:** Next.js 15, React 19, TypeScript e Tailwind CSS.
- **Dados e autenticação:** Supabase Auth, PostgreSQL, Realtime e Storage privado.
- **Conector WhatsApp:** serviço independente em Node.js com Baileys, responsável pelas sessões e integração com o WhatsApp.
- **Hospedagem operacional:** Railway para o painel e o serviço WhatsApp; Supabase para dados e arquivos.
- **Testes e qualidade:** Vitest, Playwright, auditorias PostgreSQL/RLS e GitHub Actions.

A integração WhatsApp utiliza Baileys, uma biblioteca não oficial. O uso depende de autorização do titular do número e está sujeito às limitações e mudanças do protocolo/serviço WhatsApp.

## Roadmap

As funcionalidades abaixo ainda estão em planejamento/desenvolvimento e **não devem ser consideradas disponíveis na aplicação**:

- **Ações mobile inspiradas no WhatsApp** — [Issue #148](https://github.com/deividjmoura/Customer-Conversations/issues/148): selecionar mensagens para encaminhar e responder com gesto de arrastar lateralmente. Até essa melhoria, os botões acessíveis por toque continuam disponíveis.
- **Exclusão para todos pelo WhatsApp**: não está disponível na integração Baileys 7.0.0 utilizada pelo produto. A exclusão atualmente implementada é somente local no painel; qualquer mudança dependerá de suporte técnico comprovado e de nova avaliação.

As issues [#144](https://github.com/deividjmoura/Customer-Conversations/issues/144) e [#145](https://github.com/deividjmoura/Customer-Conversations/issues/145) têm implementação parcial/concluída respectivamente: o fluxo de responder está disponível com botões acessíveis, mas os gestos/seleção mobile ainda estão na #148; a exclusão local foi implementada e não remove mensagens do WhatsApp.

Novas propostas devem ser acompanhadas por issues e só passam para a lista de funcionalidades disponíveis depois de implementadas, testadas e integradas.

## Documentação técnica

A documentação abaixo é voltada à manutenção e operação do projeto; este README não é um tutorial de instalação ou configuração.

- [CHANGELOG.md](./CHANGELOG.md) — histórico de alterações e versionamento.
- [CONTRIBUTING.md](./CONTRIBUTING.md) — política de contribuição, changelog e releases.
- [docs/architecture/connection-management.md](./docs/architecture/connection-management.md) — ciclo de vida e isolamento das conexões.
- [docs/whatsapp-connection-purge.md](./docs/whatsapp-connection-purge.md) — exclusão definitiva de conexões.
- [docs/whatsapp-media-download-recovery.md](./docs/whatsapp-media-download-recovery.md) — recuperação de mídia.
- [docs/navigation-and-auth.md](./docs/navigation-and-auth.md) — navegação, diálogos e sessão.
- [docs/testing.md](./docs/testing.md) — estratégia e suítes de teste.
- [SUPABASE.md](./SUPABASE.md) — inventário de banco, migrations, RLS e Auth.
- [DEPLOY.md](./DEPLOY.md) — fluxo operacional de publicação.
- [ENVIRONMENT.md](./ENVIRONMENT.md) — inventário de variáveis de ambiente.
- [docs/legal/README.md](./docs/legal/README.md) — documentos institucionais e legais.
